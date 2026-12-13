import type { Core } from '@strapi/strapi';
import { z } from '@strapi/utils';

import type accessService from './services/access';
import type exportService from './services/export';
import type schemaService from './services/schema';
import type { Archive, ExportedDocument } from './types';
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

  const access = (): ReturnType<typeof accessService> => strapi.plugin(PLUGIN_ID).service('access');

  /** What Ferry carries, of what this token may read. */
  const exportable = (userAbility: any): string[] =>
    schema()
      .catalogue()
      .map((type) => type.uid)
      .filter((uid) => userAbility.can(READ, uid));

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
        const { options, reader, hiddenFields } = await access().forReading(
          {
            uid,
            format: args.format as 'json' | 'csv',
            status: args.status as 'draft' | 'published',
            locale: args.locale as string | undefined,
            documentIds: args.documentIds as string[] | undefined,
            filters: args.filters as Record<string, unknown> | undefined,
            sort: args.sort as string | undefined,
            start: args.start as number,
            limit: args.limit as number,
            relations: args.relations as boolean,
            media: args.media as boolean,
          },
          userAbility
        );
        // Pages need an order that does not change between two calls.
        options.sort ??= 'documentId:asc';
        const plan = schema().plan(uid);
        const locale = plan.localized
          ? (options.locale ?? (await access().defaultLocale()))
          : undefined;
        options.locale = locale;

        const [read, total] = await Promise.all([
          exporter().read(options, reader),
          exporter().count(options),
        ]);

        const documents = thatFit(read.documents);
        const end = args.start + documents.length;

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
            ? { csv: exporter().csv(plan, read.options, documents, reader.readable) }
            : { archive }),
          hiddenFields,
          warnings: exporter().notes(plan, read.options),
        });
      },
  });
};
