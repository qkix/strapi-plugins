import type { Core } from '@strapi/strapi';
import { errors, z } from '@strapi/utils';

import type exportService from './services/export';
import type schemaService from './services/schema';
import type { Archive, ExportedDocument, Plan } from './types';
import { PLUGIN_ID } from './uids';

/**
 * Ferry for an AI client, through Strapi's own MCP server.
 *
 * One tool, which reads. The client acts for the admin user who owns the token,
 * and gets nothing that person could not open in the Content Manager: the
 * content type, the entries, the locales and the fields all go through the
 * Content Manager's own permission checker. There is no import tool. Replacing
 * content is for a person who has seen the dry run.
 */

const READ = 'plugin::content-manager.explorer.read';

/** An answer has to fit in a conversation, not in a file. */
const DEFAULT_DOCUMENTS = 20;
const MAX_DOCUMENTS = 100;
const MAX_CHARACTERS = 400_000;

/** What a role's conditions look at: "is the creator" needs the creator. */
const CREATOR = {
  createdBy: { fields: ['id'], populate: { roles: { fields: ['id'] } } },
  updatedBy: { fields: ['id'] },
};

const respond = <T extends Record<string, unknown>>(structuredContent: T) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }],
  structuredContent,
});

const outputSchema = () =>
  z.object({
    contentType: z.string(),
    format: z.enum(['json', 'csv']),
    locale: z.string().nullable().describe('The locale that was read, if the type has locales.'),
    count: z.number().describe('How many documents are in this answer.'),
    total: z.number().describe('How many documents match, that this token may read.'),
    nextStart: z
      .number()
      .nullable()
      .describe(
        'Pass it as "start" to get the documents after these. Null when these are the last.'
      ),
    archive: z
      .object({
        ferry: z.literal(1),
        contentType: z.string(),
        status: z.enum(['draft', 'published']),
        locale: z.string().optional(),
        count: z.number(),
        documents: z.array(z.record(z.string(), z.any())),
      })
      .optional()
      .describe('For json: a Ferry file. Saved as it is, Ferry can import it.'),
    csv: z.string().optional().describe('For csv: the file as text.'),
    hiddenFields: z
      .array(z.string())
      .describe('Fields left out because this token may not read them.'),
    warnings: z.array(z.string()),
  });

export const registerMcpTools = (strapi: Core.Strapi) => {
  // Absent before Strapi had an MCP server, and off unless the project asks.
  const mcp = (strapi as any).ai?.mcp;
  if (!mcp?.isEnabled?.()) return;

  const schema = (): ReturnType<typeof schemaService> => strapi.plugin(PLUGIN_ID).service('schema');
  const exporter = (): ReturnType<typeof exportService> =>
    strapi.plugin(PLUGIN_ID).service('exporter');

  const checkerFor = (uid: string, userAbility: any) =>
    strapi
      .plugin('content-manager')
      .service('permission-checker')
      .create({ userAbility, model: uid });

  /** What Ferry carries, of what this token may read. */
  const exportable = (userAbility: any): string[] =>
    schema()
      .catalogue()
      .map((type) => type.uid)
      .filter((uid) => userAbility.can(READ, uid));

  /**
   * The paths a role's field permissions are written in.
   *
   * A component is granted leaf by leaf ("seo.metaTitle"), so asking about
   * "seo" says no even to somebody who may see all of it.
   */
  const leafPaths = (attribute: any, path: string, seen: string[] = []): string[] => {
    const uid = attribute?.type === 'component' ? attribute.component : undefined;
    const component = uid && !seen.includes(uid) ? (strapi.components as any)[uid] : undefined;
    if (!component) return [path];

    return Object.entries(component.attributes)
      .filter(([name]) => name !== 'id')
      .flatMap(([name, nested]) => leafPaths(nested, `${path}.${name}`, [...seen, uid]));
  };

  /** Whether any of a field is this token's to read. */
  const readableField = (plan: Plan, checker: any) => {
    const attributes: Record<string, unknown> = schema().model(plan.uid)?.attributes ?? {};
    return (name: string): boolean =>
      leafPaths(attributes[name], name).some((leaf) => !checker.cannot.read(undefined, leaf));
  };

  const defaultLocale = async (): Promise<string | undefined> =>
    (await strapi.plugin('i18n')?.service('locales')?.getDefaultLocale?.()) ?? undefined;

  /** As many as fit. One document is always returned, whatever its size. */
  const thatFit = (documents: ExportedDocument[]): ExportedDocument[] => {
    let kept = documents;
    while (kept.length > 1 && JSON.stringify(kept).length > MAX_CHARACTERS) {
      kept = kept.slice(0, Math.ceil(kept.length / 2));
    }
    return kept;
  };

  mcp.registerTool({
    name: 'ferry_export',
    title: 'Ferry: export content',
    description: `Reads the documents of one content type out as a Ferry file: JSON with everything, or CSV with the flat fields only. Relations travel as documentIds and media as a reference, not as the file. An answer holds up to ${MAX_DOCUMENTS} documents: when "nextStart" is not null, call again with it as "start" to get the rest. Only what this token may read in the Content Manager is returned. Reads only: there is no import tool.`,
    auth: { policies: [{ action: `plugin::${PLUGIN_ID}.export` }] },
    resolveInputSchema: ({ userAbility }: any) => {
      const uids = exportable(userAbility);
      return z.object({
        contentType:
          uids.length > 0
            ? z.enum(uids as [string, ...string[]])
            : z.string().describe('This token may not read any content type Ferry can export.'),
        format: z.enum(['json', 'csv']).default('json'),
        status: z
          .enum(['draft', 'published'])
          .default('draft')
          .describe('Which version to read. Ignored by a content type without drafts.'),
        locale: z
          .string()
          .optional()
          .describe('One locale code. Leave out for the default locale.'),
        documentIds: z.array(z.string().min(1)).max(MAX_DOCUMENTS).optional(),
        filters: z
          .record(z.string(), z.any())
          .optional()
          .describe('Strapi filters, e.g. {"title":{"$containsi":"news"}}.'),
        sort: z.string().optional().describe('E.g. "title:asc". Leave out to sort by documentId.'),
        start: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(MAX_DOCUMENTS).default(DEFAULT_DOCUMENTS),
        relations: z.boolean().default(true),
        media: z.boolean().default(true),
      });
    },
    resolveOutputSchema: outputSchema,
    createHandler:
      (_strapi: Core.Strapi, { userAbility }: any) =>
      async ({ args }: any) => {
        const uid: string = args.contentType;
        const checker = checkerFor(uid, userAbility);

        // The same answer for a type that is excluded, missing or not this
        // token's to read: which of the three it is, is not its business.
        if (!schema().allowed(uid) || !schema().model(uid) || checker.cannot.read()) {
          throw new errors.ForbiddenError(`There is no content type ${uid} you can export.`);
        }

        // Refuses a filter or a sort on a field this token may not read, then
        // adds the conditions of its role: its own entries, its locales.
        const asked = {
          ...(args.filters ? { filters: args.filters } : {}),
          ...(args.sort ? { sort: args.sort } : {}),
        };
        await checker.validateQuery(asked);
        const permitted = await checker.sanitizedQuery.read(asked);

        const plan = schema().plan(uid);
        const locale = plan.localized ? (args.locale ?? (await defaultLocale())) : undefined;
        const options = {
          uid,
          format: args.format,
          status: args.status,
          locale,
          documentIds: args.documentIds,
          filters: permitted.filters,
          sort: permitted.sort ?? 'documentId:asc',
          start: args.start,
          limit: args.limit,
          relations: args.relations,
          media: args.media,
        };

        const [read, total] = await Promise.all([
          exporter().read(options, {
            populate: CREATOR,
            sanitize: (raw) => checker.sanitizeOutput(raw),
          }),
          exporter().count(options),
        ]);

        const documents = thatFit(read.documents);
        const end = args.start + documents.length;
        const readable = readableField(plan, checker);
        const fields = [
          ...plan.scalars,
          ...plan.relations,
          ...plan.components,
          ...plan.dynamicZones,
          ...plan.media,
        ].map((field) => field.name);

        const archive: Archive = {
          ferry: 1,
          contentType: uid,
          status: read.options.status,
          ...(locale ? { locale } : {}),
          count: documents.length,
          documents,
        };

        return respond({
          contentType: uid,
          format: args.format as 'json' | 'csv',
          locale: locale ?? null,
          count: documents.length,
          total,
          nextStart: documents.length > 0 && end < total ? end : null,
          ...(args.format === 'csv'
            ? { csv: exporter().csv(plan, read.options, documents, readable) }
            : { archive }),
          hiddenFields: fields.filter((name) => !readable(name)),
          warnings: exporter().notes(plan, read.options),
        });
      },
  });
};
