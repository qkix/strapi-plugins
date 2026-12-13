import type { Core } from '@strapi/strapi';
import { errors, z } from '@strapi/utils';

import type { AdminUser, Assignment, Stage, Transition, Workflow } from './types';
import { PLUGIN_ID } from './uids';

/**
 * Greenlight for an AI client, through Strapi's own MCP server.
 *
 * Two tools. One reads where a document is in review and what keeps it from
 * being published. The other asks for a review: it moves a document from the
 * first stage to the second, and that is the only move there is. Neither takes
 * a stage to move to, so no call can approve a document, send it back or skip a
 * step. Approval stays with a person.
 *
 * The client acts for the admin user who owns the token, and both tools go
 * through the Content Manager's permission checker first: a document the token
 * may not read has no review to look at.
 */

const HISTORY_LINES = 5;
const MAX_COMMENT = 1000;

/** What a role's conditions look at: "is the creator" needs the creator. */
const CREATOR = {
  createdBy: { fields: ['id'], populate: { roles: { fields: ['id'] } } },
  updatedBy: { fields: ['id'] },
};

const respond = <T extends Record<string, unknown>>(structuredContent: T) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }],
  structuredContent,
});

const isoDate = (value: unknown): string => new Date(value as string).toISOString();

const reviewSchema = () =>
  z.object({
    contentType: z.string(),
    documentId: z.string(),
    locale: z.string().nullable(),
    underReview: z
      .boolean()
      .describe('False when the content type has no review workflow. Nothing else applies then.'),
    workflow: z.string().nullable(),
    stages: z
      .array(z.object({ name: z.string(), approves: z.boolean() }))
      .describe('In order. The one that approves is the only one a document is published from.'),
    stage: z.string().nullable().describe('Where the document is now.'),
    reviewer: z.string().nullable().describe('Who it is assigned to.'),
    publishable: z.boolean().describe('Whether review allows publishing it now.'),
    blockedBy: z.string().nullable().describe('Why not, in words for a person.'),
    canRequestReview: z.boolean(),
    cannotRequestBecause: z.string().nullable(),
    history: z
      .array(
        z.object({
          from: z.string().nullable(),
          to: z.string(),
          by: z.string().nullable(),
          comment: z.string().nullable(),
          at: z.string(),
        })
      )
      .describe('The latest moves, newest first. A reviewer who sent it back may say why.'),
  });

export const registerMcpTools = (strapi: Core.Strapi) => {
  // Absent before Strapi had an MCP server, and off unless the project asks.
  const mcp = (strapi as any).ai?.mcp;
  if (!mcp?.isEnabled?.()) return;

  const service = (name: string) => strapi.plugin(PLUGIN_ID).service(name);
  const auth = { policies: [{ action: `plugin::${PLUGIN_ID}.read` }] };

  const target = {
    contentType: z.string().min(1).describe('The uid, e.g. api::article.article.'),
    documentId: z.string().min(1),
    locale: z.string().optional().describe('One locale code. Leave out for the default locale.'),
  };

  /**
   * The document in one locale, and what this token may do to it.
   *
   * "Not yours" and "not there" get the same answer, so that nobody can find
   * out which documents exist by asking about their review.
   */
  const open = async (args: any, userAbility: any) => {
    const uid: string = args.contentType;
    const documentId: string = args.documentId;
    const gate = service('gate');

    const exists = Boolean(strapi.contentTypes[uid as never]);
    const locale: string | null =
      exists && gate.isLocalized(uid) ? (args.locale ?? (await gate.defaultLocale())) : null;

    const checker = exists
      ? strapi
          .plugin('content-manager')
          .service('permission-checker')
          .create({ userAbility, model: uid })
      : null;
    const document = checker
      ? await strapi.documents(uid as never).findOne({
          documentId,
          ...(locale ? { locale } : {}),
          status: 'draft',
          populate: CREATOR,
        } as never)
      : null;

    if (!checker || !document || checker.cannot.read(document)) {
      throw new errors.NotFoundError(
        `There is no document ${documentId} of ${uid} you can read${locale ? ` in ${locale}` : ''}.`
      );
    }

    return { uid, documentId, locale, mayEdit: !checker.cannot.update(document) };
  };

  /** The token's owner, with the roles the stages are guarded by. */
  const ownerOf = async (user: { id: number }): Promise<AdminUser> =>
    (await strapi.db
      .query('admin::user')
      .findOne({ where: { id: user.id }, populate: ['roles'] })) as AdminUser;

  /**
   * Whether a review can be asked for, and between which two stages.
   *
   * The second stage must not be the one that approves: in a workflow of two
   * stages there is no review to ask for, only an approval to give.
   */
  const requestOf = (wf: Workflow, current: Stage | null, owner: AdminUser, mayEdit: boolean) => {
    const [first, second] = wf.stages;
    const refuse = (reason: string) => ({ allowed: false as const, reason, first, second });

    if (!second || second.isTerminal) {
      return refuse(
        `The workflow "${wf.name}" has no review stage before approval. A person has to approve this document.`
      );
    }
    if (current && current.id === second.id) {
      return refuse(`A review has already been asked for: it is at "${second.name}".`);
    }
    if (current && current.id !== first.id) {
      return refuse(
        `It is at "${current.name}". A review can only be asked for from "${first.name}".`
      );
    }
    if (!mayEdit) return refuse('You may not edit this document, so you cannot send it to review.');

    const permission = service('permission');
    if (!permission.canMoveFrom(first, owner) || !permission.canMoveTo(second, owner)) {
      return refuse(`Your role cannot move documents from "${first.name}" to "${second.name}".`);
    }
    return { allowed: true as const, reason: null, first, second };
  };

  const describe = async (
    { uid, documentId, locale, mayEdit }: Awaited<ReturnType<typeof open>>,
    user: { id: number }
  ) => {
    const base = { contentType: uid, documentId, locale };
    const wf = (await service('workflow').resolveForContentType(uid)) as Workflow | null;
    if (!wf) {
      return {
        ...base,
        underReview: false,
        workflow: null,
        stages: [],
        stage: null,
        reviewer: null,
        publishable: true,
        blockedBy: null,
        canRequestReview: false,
        cannotRequestBecause: 'This content type has no review workflow.',
        history: [],
      };
    }

    const gate = service('gate');
    const current = (await service('assignment').get(uid, documentId, locale)) as Assignment | null;
    const stage = gate.effectiveStage(wf, current) as Stage | null;
    const publishable: boolean = gate.publishable(wf, current);
    const approving = service('workflow').terminalStage(wf) as Stage;
    const request = requestOf(wf, stage, await ownerOf(user), mayEdit);
    const history = (await service('assignment').history(uid, documentId, locale)) as Transition[];

    return {
      ...base,
      underReview: true,
      workflow: wf.name,
      stages: wf.stages.map(({ name, isTerminal }) => ({ name, approves: isTerminal === true })),
      stage: stage?.name ?? null,
      reviewer: (await gate.assigneeName(current?.assigneeId)) as string | null,
      publishable,
      blockedBy: publishable
        ? null
        : `It has not been approved: it is at "${stage?.name ?? 'unknown'}", and only "${approving.name}" can be published. A person has to move it there.`,
      canRequestReview: request.allowed,
      cannotRequestBecause: request.reason,
      history: history.slice(0, HISTORY_LINES).map((line) => ({
        from: line.fromStageName,
        to: line.toStageName,
        by: line.byUserName,
        comment: line.comment,
        at: isoDate(line.createdAt),
      })),
    };
  };

  mcp.registerTool({
    name: 'greenlight_get_review',
    title: 'Greenlight: where a document is in review',
    description:
      'Says which review stage a document is at, who reviews it, whether review allows publishing it, and if not, why. Use it before publishing, and when a publish was refused. It changes nothing.',
    auth,
    resolveInputSchema: () => z.object(target),
    resolveOutputSchema: reviewSchema,
    createHandler:
      (_strapi: Core.Strapi, { userAbility, user }: any) =>
      async ({ args }: any) =>
        respond(await describe(await open(args, userAbility), user)),
  });

  mcp.registerTool({
    name: 'greenlight_request_review',
    title: 'Greenlight: ask for a review',
    description:
      'Sends a document to review: moves it from the first stage of its workflow to the next one, and records who asked. It cannot approve a document, send one back, or move it anywhere else. Those are for a person. Use it when the edits are done and the document should be looked at.',
    auth,
    resolveInputSchema: () =>
      z.strictObject({
        ...target,
        comment: z
          .string()
          .max(MAX_COMMENT)
          .optional()
          .describe('A note for the reviewer, kept in the history.'),
      }),
    resolveOutputSchema: () => reviewSchema().extend({ requested: z.boolean() }),
    createHandler:
      (_strapi: Core.Strapi, { userAbility, user }: any) =>
      async ({ args }: any) => {
        const document = await open(args, userAbility);
        const { uid, documentId, locale } = document;

        const wf = (await service('workflow').resolveForContentType(uid)) as Workflow | null;
        if (!wf) throw new errors.ApplicationError(`${uid} has no review workflow.`);

        const owner = await ownerOf(user);
        const before = (await service('assignment').get(
          uid,
          documentId,
          locale
        )) as Assignment | null;
        // A document nobody has reviewed yet counts as being at the first stage.
        const stage = before
          ? (wf.stages.find((candidate) => candidate.id === before.stageId) ?? null)
          : wf.stages[0];
        const request = requestOf(wf, stage, owner, document.mayEdit);
        if (!request.allowed) throw new errors.ForbiddenError(request.reason);

        const current = (await service('assignment').ensure(uid, documentId, locale)) as Assignment;
        // Read again, in case it moved while this was being decided.
        if (current.stageId !== request.first.id) {
          throw new errors.ApplicationError(
            'This document changed stage a moment ago. Read its review again.'
          );
        }

        await service('assignment').transition({
          uid,
          documentId,
          locale,
          toStageId: request.second.id,
          comment: args.comment,
          version: current.version,
          user: owner,
        });

        return respond({ ...(await describe(document, user)), requested: true });
      },
  });
};
