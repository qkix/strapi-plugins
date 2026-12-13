import type { Core } from '@strapi/strapi';
import { errors, z } from '@strapi/utils';

import type accessService from './services/access';
import type diffService from './services/diff';
import type restoreService from './services/restore';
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

  const summarise = async (rows: any[], userAbility: any) =>
    (await access().withoutPrivateTitles(rows, userAbility)).map((row) => ({
      id: row.id,
      locale: row.locale ?? null,
      origin: row.origin,
      label: row.label ?? null,
      pinned: Boolean(row.pinned),
      userId: row.userId ?? null,
      createdAt: isoDate(row.createdAt),
    }));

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
        const { read } = await access().readableVersion(args.version, userAbility);
        if (args.against !== undefined) await access().readableVersion(args.against, userAbility);

        const result = await diff().between(args.version, args.against);
        const visible = access().visibleChanges(result.changes, read, userAbility);

        return respond({
          from: result.from?.id ?? null,
          to: result.to.id,
          identical: result.identical,
          changes: visible as unknown as Record<string, unknown>[],
          hiddenChanges: result.changes.length - visible.length,
        });
      },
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
        const { version } = await access().readableVersion(args.version, userAbility);
        const uid: string = version.contentType;
        if (!(await access().check(version, 'update', userAbility)).exists) {
          throw new errors.ApplicationError(
            'The document, or its version in this locale, has been deleted. It can only be restored by hand.'
          );
        }

        const preview = await restore().preview(args.version);
        const fields = await access().restorableFields(version, preview, userAbility);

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
