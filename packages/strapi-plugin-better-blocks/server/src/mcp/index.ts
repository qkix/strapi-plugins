import type { Core } from '@strapi/strapi';
import { errors, z } from '@strapi/utils';

import { checkDocument } from './check';
import { findBetterBlocksFields } from './fields';

/** Generous for an article, small enough to parse without holding up Strapi. */
const MAX_MARKDOWN = 200_000;

const WRITE_ACTIONS = ['create', 'update'].map(
  (action) => `plugin::content-manager.explorer.${action}`
);

const respond = <T extends Record<string, unknown>>(structuredContent: T) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }],
  structuredContent,
});

/**
 * Better Blocks for an AI client, through Strapi's own MCP server.
 *
 * To that server a Better Blocks field is "any JSON": nothing tells a client
 * what belongs in it, and nothing stops a document that breaks the editor. These
 * two tools fill that gap. They read and write nothing - saving stays with
 * Strapi's tools, and with the token's permissions there.
 */
export const registerMcpTools = (strapi: Core.Strapi) => {
  // Absent before Strapi had an MCP server, and off unless the project asks.
  const mcp = (strapi as any).ai?.mcp;
  if (!mcp?.isEnabled?.()) return;

  const fields = findBetterBlocksFields(strapi);
  if (fields.length === 0) return;

  const uids = [...new Set(fields.map((field) => field.uid))];
  const auth = {
    policies: uids.flatMap((subject) =>
      WRITE_ACTIONS.map((action) => ({ action, subject }))
    ),
  };

  /** Only the content types this token may write to: the rest is not its business. */
  const describeFields = (userAbility: any): string => {
    const writable = fields.filter(({ uid }) =>
      WRITE_ACTIONS.some((action) => userAbility.can(action, uid))
    );
    return `Better Blocks fields: ${writable
      .map(({ uid, path }) => `${uid} ${path}`)
      .join(', ')}.`;
  };

  mcp.registerTool({
    name: 'better_blocks_from_markdown',
    title: 'Better Blocks: convert markdown',
    description:
      'Turns markdown into the JSON document a Better Blocks field stores. Use it whenever you write new content for such a field, then pass the returned document, unchanged, as the field value to the create or update tool. Supports headings, lists, to-do lists, tables, quotes, code, images, links and LaTeX math. HTML is kept as plain text. Saves nothing.',
    auth,
    resolveInputSchema: ({ userAbility }: any) =>
      z.object({
        markdown: z
          .string()
          .min(1)
          .max(MAX_MARKDOWN)
          .describe(describeFields(userAbility)),
      }),
    resolveOutputSchema: () => z.object({ document: z.array(z.any()) }),
    createHandler:
      () =>
      async ({ args }: any) => {
        const { parseMarkdownToSlate } = await import('./markdown');
        const document = parseMarkdownToSlate(args.markdown);
        if (!document) {
          throw new errors.ValidationError('There is nothing to convert.');
        }
        return respond({ document });
      },
  });

  mcp.registerTool({
    name: 'better_blocks_validate',
    title: 'Better Blocks: check a document',
    description:
      'Checks a Better Blocks document before it is saved. Use it after changing an existing document by hand: an invalid one can stop the editor from opening. "unknown-blocks" means block types Better Blocks does not have. Leave those alone if they were in the document already, because another plugin may add them; otherwise the type is misspelt. Saves nothing.',
    auth,
    resolveInputSchema: ({ userAbility }: any) =>
      z.object({
        document: z.array(z.any()).describe(describeFields(userAbility)),
      }),
    resolveOutputSchema: () => {
      const issue = z.object({ path: z.string(), message: z.string() });
      return z.object({
        status: z.enum(['valid', 'unknown-blocks', 'invalid']),
        issues: z.array(issue),
        unknownBlocks: z.array(issue),
      });
    },
    createHandler:
      () =>
      async ({ args }: any) =>
        respond({ ...checkDocument(args.document) }),
  });
};
