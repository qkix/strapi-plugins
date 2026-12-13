import type { Core } from '@strapi/strapi';
import { z } from '@strapi/utils';

import type redirectsService from './services/redirects';
import { PLUGIN_ID } from './uids';

/**
 * Signpost for an AI client, through Strapi's own MCP server.
 *
 * The client acts for the admin user who owns the token. It sees the list with
 * "See redirects" and adds to it with "Change redirects", the same two
 * permissions the admin panel asks for. There is no tool to change or delete a
 * redirect: undoing what a client got wrong stays with a person.
 */

const ORIGINS = ['manual', 'automatic', 'import'] as const;

const redirectSchema = () =>
  z.object({
    id: z.number(),
    source: z.string().describe('The old path.'),
    target: z.string().describe('Where it leads: a path on the site, or a full URL.'),
    status: z.number().describe('301 for a permanent move, 302 for a temporary one.'),
    enabled: z.boolean(),
    origin: z
      .string()
      .describe('manual: added by a person. automatic: an entry moved. import: from a CSV file.'),
    createdAt: z.string(),
    endsAt: z
      .string()
      .nullable()
      .describe('Where a visitor ends up when the target has a redirect of its own.'),
  });

const respond = <T extends Record<string, unknown>>(structuredContent: T) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }],
  structuredContent,
});

const isoDate = (value: unknown): string => new Date(value as string).toISOString();

export const registerMcpTools = (strapi: Core.Strapi) => {
  // Absent before Strapi had an MCP server, and off unless the project asks.
  const mcp = (strapi as any).ai?.mcp;
  if (!mcp?.isEnabled?.()) return;

  const service = (): ReturnType<typeof redirectsService> =>
    strapi.plugin(PLUGIN_ID).service('redirects');

  const allowedTo = (action: 'read' | 'manage') => ({
    policies: [{ action: `plugin::${PLUGIN_ID}.${action}` }],
  });

  const tidy = (row: any) => ({ ...row, createdAt: isoDate(row.createdAt) });

  mcp.registerTool({
    name: 'signpost_list_redirects',
    title: 'Signpost: list redirects',
    description:
      'Lists redirects, newest first. "search" matches part of the old or the new address. Use it to see what exists before adding a redirect, or to find the ones that lead to a page.',
    auth: allowedTo('read'),
    resolveInputSchema: () =>
      z.object({
        search: z.string().max(2048).optional().describe('Part of an address, e.g. /blog/.'),
        origin: z.enum(ORIGINS).optional(),
        enabled: z.boolean().optional().describe('Only those switched on, or only those off.'),
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(100).default(20),
      }),
    resolveOutputSchema: () =>
      z.object({ redirects: z.array(redirectSchema()), total: z.number() }),
    createHandler:
      () =>
      async ({ args }: any) => {
        const { page, pageSize, ...filters } = args;
        const { data, meta } = await service().find(filters, page, pageSize);
        return respond({ redirects: data.map(tidy), total: meta.total });
      },
  });

  mcp.registerTool({
    name: 'signpost_lookup_redirect',
    title: 'Signpost: where does a path lead',
    description:
      'Says where a visitor who asks for one path is sent, following redirects to the end. This is the answer the site gets. "redirects" is false when the path has no redirect that is switched on.',
    auth: allowedTo('read'),
    resolveInputSchema: () =>
      z.object({
        path: z.string().min(1).max(2048).describe('A path that starts with /, e.g. /old-page.'),
      }),
    resolveOutputSchema: () =>
      z.object({
        redirects: z.boolean(),
        target: z.string().nullable(),
        status: z.number().nullable(),
      }),
    createHandler:
      () =>
      async ({ args }: any) => {
        const found = await service().lookup(args.path);
        return respond({
          redirects: Boolean(found),
          target: found?.target ?? null,
          status: found?.status ?? null,
        });
      },
  });

  mcp.registerTool({
    name: 'signpost_add_redirect',
    title: 'Signpost: add a redirect',
    description:
      'Adds one redirect from an old path to a new address. It is refused, with the reason, when the old path already has a redirect or when it would send visitors round in circles. It works for visitors at once unless "enabled" is false. It cannot change or delete a redirect.',
    auth: allowedTo('manage'),
    resolveInputSchema: () =>
      z.object({
        source: z
          .string()
          .min(1)
          .describe('The old path, e.g. /old-page. Without the part from ? or #.'),
        target: z
          .string()
          .min(1)
          .describe('The new address: a path that starts with /, or a full https:// URL.'),
        status: z
          .union([z.literal(301), z.literal(302)])
          .default(301)
          .describe('301 for a permanent move, 302 for a temporary one.'),
        enabled: z.boolean().default(true),
      }),
    resolveOutputSchema: () => z.object({ redirect: redirectSchema() }),
    createHandler:
      () =>
      async ({ args }: any) => {
        const { source, target, status, enabled } = args;
        const redirect = await service().save({ source, target, status, enabled });
        return respond({ redirect: tidy(redirect) });
      },
  });
};
