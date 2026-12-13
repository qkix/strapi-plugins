import type { Core } from '@strapi/strapi';
import { errors, z } from '@strapi/utils';

import type accessService from './services/access';
import type { Target } from './services/access';
import type diffService from './services/diff';
import type { FieldChange } from './services/diff';
import type restoreService from './services/restore';
import { FIELDS_TO_IGNORE } from './services/serializer';
import { VERSION_UID } from './services/snapshot';

/**
 * Rewind for an AI client, through Strapi's own MCP server.
 *
 * The client acts for the admin user who owns the token, and gets nothing that
 * person could not do by hand: every call goes through the access service.
 */

const SUMMARY_FIELDS = ['id', 'locale', 'origin', 'label', 'pinned', 'userId', 'createdAt'];

const versionSchema = () =>
  z.object({
    id: z.number(),
    locale: z.string().nullable(),
    origin: z.string().describe('The action that made this version, e.g. update or publish.'),
    label: z.string().nullable(),
    pinned: z.boolean(),
    userId: z.number().nullable().describe('The admin user who saved it.'),
    createdAt: z.string(),
  });

const respond = <T extends Record<string, unknown>>(structuredContent: T) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }],
  structuredContent,
});

const isoDate = (value: unknown): string => new Date(value as string).toISOString();

export const registerMcpTools = (strapi: Core.Strapi, trackedTypes: string[]) => {
  // Absent before Strapi had an MCP server, and off unless the project asks.
  const mcp = (strapi as any).ai?.mcp;
  if (!mcp?.isEnabled?.()) return;

  const uids = trackedTypes.filter((uid) => strapi.contentTypes[uid as never]);
  if (uids.length === 0) return;

  const access = (): ReturnType<typeof accessService> => strapi.plugin('rewind').service('access');
  const diff = (): ReturnType<typeof diffService> => strapi.plugin('rewind').service('diff');
  const restore = (): ReturnType<typeof restoreService> =>
    strapi.plugin('rewind').service('restore');

  /** Offered to a token that may do this to at least one versioned type. */
  const allowedOnAny = (action: 'read' | 'update') => ({
    policies: uids.map((subject) => ({
      action: `plugin::content-manager.explorer.${action}`,
      subject,
    })),
  });

  /**
   * A version, if its document may be read.
   *
   * "Not yours" and "not there" get the same answer: ids are sequential, and
   * telling them apart would let a client count another team's edits.
   */
  const readableVersion = async (id: number, userAbility: any) => {
    const version = await strapi.db.query(VERSION_UID).findOne({ where: { id } });
    const read = version && (await access().check(version as Target, 'read', userAbility));
    if (!read?.allowed) throw new errors.NotFoundError(`There is no version ${id} you can read.`);
    return { version, read };
  };

  mcp.registerTool({
    name: 'rewind_list_versions',
    title: 'Rewind: list versions',
    description:
      'Lists the saved versions of one document, newest first. Use it to find the version id that rewind_compare_versions and rewind_restore_version need. Does not return the content.',
    auth: allowedOnAny('read'),
    resolveInputSchema: () =>
      z.object({
        contentType: z.enum(uids as [string, ...string[]]),
        documentId: z.string().min(1),
        locale: z.string().optional().describe('Only this locale. Leave out for every locale.'),
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(100).default(20),
      }),
    resolveOutputSchema: () => z.object({ versions: z.array(versionSchema()), total: z.number() }),
    createHandler:
      (_strapi: Core.Strapi, { userAbility }: any) =>
      async ({ args }: any) => {
        const { contentType, documentId, locale, page, pageSize } = args;
        const readable = await access().readableLocales(contentType, documentId, userAbility);
        const locales = locale ? readable.filter((code) => code === locale) : readable;
        if (locales.length === 0) return respond({ versions: [], total: 0 });

        const where = {
          contentType,
          relatedDocumentId: documentId,
          $or: locales.map((code) => ({ locale: code })),
        };
        const [rows, total] = await Promise.all([
          strapi.db.query(VERSION_UID).findMany({
            select: [...SUMMARY_FIELDS, 'contentType', 'relatedDocumentId'],
            where,
            orderBy: { id: 'desc' },
            limit: pageSize,
            offset: (page - 1) * pageSize,
          }),
          strapi.db.query(VERSION_UID).count({ where }),
        ]);

        return respond({ versions: await summarise(rows, userAbility), total });
      },
  });

  /** The label is the entry's title, so it is hidden along with any field. */
  const summarise = async (rows: any[], userAbility: any) => {
    const showsLabel = new Map<string | null, boolean>();
    for (const row of rows) {
      if (showsLabel.has(row.locale)) continue;
      const read = await access().check(row, 'read', userAbility);
      showsLabel.set(row.locale, read.forbiddenFields(fieldsOf(row.contentType)).length === 0);
    }
    return rows.map((row) => ({
      id: row.id,
      locale: row.locale ?? null,
      origin: row.origin,
      label: showsLabel.get(row.locale) ? (row.label ?? null) : null,
      pinned: Boolean(row.pinned),
      userId: row.userId ?? null,
      createdAt: isoDate(row.createdAt),
    }));
  };

  /** The fields an editor sees, without the ones Strapi keeps for itself. */
  const fieldsOf = (uid: string): string[] =>
    Object.entries((strapi.getModel(uid as never) as any).attributes)
      .filter(
        ([name, attribute]: [string, any]) =>
          !FIELDS_TO_IGNORE.includes(name) && attribute.type !== 'password'
      )
      .map(([name]) => name);

  mcp.registerTool({
    name: 'rewind_compare_versions',
    title: 'Rewind: compare versions',
    description:
      'Shows what changed, field by field. Compares a version with the one saved before it, or with another version of the same document and locale when "against" is given. Text comes back as spans marked equal, added or removed.',
    auth: allowedOnAny('read'),
    resolveInputSchema: () =>
      z.object({
        version: z.number().int().describe('A version id from rewind_list_versions.'),
        against: z.number().int().optional().describe('Another version id to compare with.'),
      }),
    resolveOutputSchema: () =>
      z.object({
        from: z.number().nullable().describe('The older version id, or null for the first one.'),
        to: z.number(),
        identical: z.boolean(),
        changes: z.array(z.record(z.string(), z.any())),
        hiddenChanges: z
          .number()
          .describe('How many more fields changed that this token may not read.'),
      }),
    createHandler:
      (_strapi: Core.Strapi, { userAbility }: any) =>
      async ({ args }: any) => {
        const { read } = await readableVersion(args.version, userAbility);
        if (args.against !== undefined) await readableVersion(args.against, userAbility);

        const result = await diff().between(args.version, args.against);
        const forbidden = read.forbiddenFields(result.changes.map((change) => change.field));
        const visible = result.changes.filter((change) => !forbidden.includes(change.field));

        return respond({
          from: result.from?.id ?? null,
          to: result.to.id,
          identical: result.identical,
          changes: visible.map((change) => withoutPrivateLabels(change, userAbility)),
          hiddenChanges: result.changes.length - visible.length,
        });
      },
  });

  const withoutPrivateLabels = (change: FieldChange, userAbility: any): FieldChange => ({
    ...change,
    ...(change.linked && {
      linked: access().withoutPrivateLabels(change.linked, userAbility),
    }),
    ...(change.unlinked && {
      unlinked: access().withoutPrivateLabels(change.unlinked, userAbility),
    }),
  });

  mcp.registerTool({
    name: 'rewind_restore_version',
    title: 'Rewind: restore a version',
    description:
      'Puts a saved version back as the draft. Never publishes. The current state is saved as a version first, so a restore can be undone. Call it with dryRun true first, and show the person what it would do: fields that are not localized change in every locale.',
    auth: allowedOnAny('update'),
    resolveInputSchema: () =>
      z.object({
        version: z.number().int().describe('A version id from rewind_list_versions.'),
        dryRun: z
          .boolean()
          .default(false)
          .describe('Report what would happen without changing anything.'),
      }),
    resolveOutputSchema: () =>
      z.object({
        restored: z.boolean(),
        documentId: z.string(),
        locale: z.string().nullable(),
        fields: z.array(z.string()).describe('The fields written back.'),
        changesEveryLocale: z.array(z.string()).describe('Fields shared between locales.'),
        goesLive: z
          .boolean()
          .describe('True for a content type without drafts: what is restored is public at once.'),
        lostReferences: z.number().describe('Linked entries and files that no longer exist.'),
        warnings: z.array(z.string()),
      }),
    createHandler:
      (_strapi: Core.Strapi, { userAbility, user }: any) =>
      async ({ args }: any) => {
        const { version } = await readableVersion(args.version, userAbility);
        const uid: string = version.contentType;
        const update = await access().check(version, 'update', userAbility);

        if (!update.exists) {
          throw new errors.ApplicationError(
            'The document, or its version in this locale, has been deleted. It can only be restored by hand.'
          );
        }
        if (!update.allowed) throw new errors.ForbiddenError('You may not edit this document.');

        const preview = await restore().preview(args.version);
        const skipped = [...preview.unsupportedFields, ...preview.fieldsDropped];
        const relations = Object.keys(version.relations ?? {}).filter(
          (name) => !skipped.includes(name)
        );
        const fields = [...new Set([...preview.fieldsToRestore, ...relations])];

        // All or nothing. Leaving out the fields somebody may not edit would
        // produce a document that never existed, and call it restored.
        const forbidden = update.forbiddenFields(fields);
        if (forbidden.length > 0) {
          throw new errors.ForbiddenError(
            `This version contains fields you may not edit: ${forbidden.join(', ')}.`
          );
        }

        const { warnings } = args.dryRun
          ? { warnings: [] as string[] }
          : await restore().apply(args.version, Number(user.id));

        return respond({
          restored: !args.dryRun,
          documentId: version.relatedDocumentId,
          locale: version.locale ?? null,
          fields,
          changesEveryLocale: preview.crossLocaleFields,
          goesLive: !strapi.contentTypes[uid as never]?.options?.draftAndPublish,
          lostReferences: preview.brokenRelations.length + preview.missingMedia.length,
          warnings,
        });
      },
  });
};
