import type { Core } from '@strapi/strapi';
import { z } from '@strapi/utils';

import type { RawAttribute, RawModel } from './services/graph';
import type { Graph } from './types';
import { PLUGIN_ID } from './uids';

/**
 * Blueprint for an AI client, through Strapi's own MCP server.
 *
 * One tool, which reads. It answers with the graph the diagram is drawn from,
 * so a client learns how the content types hang together without opening them
 * one by one. It is guarded by the permission that guards the diagram, and
 * `exclude` from the config applies to it as well. It returns the schema only,
 * never an entry.
 */

const respond = <T extends Record<string, unknown>>(structuredContent: T) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }],
  structuredContent,
});

const fieldSchema = () =>
  z.object({
    name: z.string(),
    type: z.string().describe('The Strapi attribute type, e.g. string, media, relation.'),
    required: z.boolean().optional(),
    relation: z.string().optional().describe('For a relation: oneToMany, manyToOne and so on.'),
    target: z.string().optional().describe('For a relation: the uid it points at.'),
    component: z.string().optional().describe('For a component: its uid.'),
    repeatable: z.boolean().optional(),
    components: z.array(z.string()).optional().describe('For a dynamic zone: what it may hold.'),
  });

const outputSchema = () =>
  z.object({
    contentTypes: z.array(
      z.object({
        uid: z.string(),
        name: z.string(),
        kind: z.enum(['collectionType', 'singleType']),
        draftAndPublish: z.boolean(),
        localized: z.boolean(),
        fields: z.array(fieldSchema()),
      })
    ),
    components: z.array(
      z.object({ uid: z.string(), name: z.string(), fields: z.array(fieldSchema()) })
    ),
    links: z
      .array(
        z.object({
          from: z.string(),
          field: z.string(),
          to: z.string(),
          kind: z.enum(['relation', 'component', 'dynamiczone']),
          many: z.boolean(),
        })
      )
      .describe(
        'One line per reason two of them are joined. A relation with two sides is listed once, from the side that owns it.'
      ),
    unknown: z
      .array(z.string())
      .describe('Uids that were asked for and are not here: misspelt, or left out by the options.'),
  });

export const registerMcpTools = (strapi: Core.Strapi) => {
  // Absent before Strapi had an MCP server, and off unless the project asks.
  const mcp = (strapi as any).ai?.mcp;
  if (!mcp?.isEnabled?.()) return;

  const modelOf = (uid: string): RawModel | undefined =>
    (strapi.contentTypes as any)[uid] ?? (strapi.components as any)?.[uid];

  /** What the graph says about a field, and where the field leads. */
  const fieldsOf = (node: Graph['nodes'][number]) => {
    const attributes: Record<string, RawAttribute> = modelOf(node.uid)?.attributes ?? {};
    return node.fields.map((field) => {
      const { target, component, components, repeatable } = attributes[field.name] ?? {};
      return {
        ...field,
        ...(field.type === 'relation' && target ? { target } : {}),
        ...(field.type === 'component' && component ? { component } : {}),
        ...(field.type === 'component' && repeatable ? { repeatable: true } : {}),
        ...(field.type === 'dynamiczone' ? { components: components ?? [] } : {}),
      };
    });
  };

  mcp.registerTool({
    name: 'blueprint_describe_schema',
    title: 'Blueprint: describe the schema',
    description:
      'Returns the content types and components of this project, their fields, and how they are joined by relations, components and dynamic zones. Use it before reading or writing content, to learn which type holds what and what a relation points at. On a large project, pass "uids" to get a few types and everything joined to them. Returns the schema only, never entries.',
    auth: { policies: [{ action: `plugin::${PLUGIN_ID}.read` }] },
    resolveInputSchema: () =>
      z.object({
        uids: z
          .array(z.string().min(1))
          .max(200)
          .optional()
          .describe(
            'Only these content types and components, e.g. ["api::article.article"]. Their links to anything else are still listed. Leave out for the whole schema.'
          ),
        includeComponents: z.boolean().default(true),
        includePluginTypes: z
          .boolean()
          .default(false)
          .describe('Also the content types of Strapi and of plugins, such as users and files.'),
        includeDefaultFields: z
          .boolean()
          .default(false)
          .describe('Also createdAt, updatedAt, publishedAt, locale and the like.'),
      }),
    resolveOutputSchema: outputSchema,
    createHandler:
      () =>
      async ({ args }: any) => {
        const graph: Graph = strapi
          .plugin(PLUGIN_ID)
          .service('graph')
          .build({
            includeForeign: args.includePluginTypes,
            includeComponents: args.includeComponents,
            includeDefaultFields: args.includeDefaultFields,
            // What the project said never belongs on the picture stays off it.
            exclude: strapi.config.get(`plugin::${PLUGIN_ID}.exclude`, []) as string[],
          });

        const asked: string[] | undefined = args.uids;
        const present = new Set(graph.nodes.map((node) => node.uid));
        const wanted = (uid: string) => !asked || asked.includes(uid);
        const nodes = graph.nodes.filter((node) => wanted(node.uid));

        return respond({
          contentTypes: nodes
            .filter((node) => node.kind !== 'component')
            .map((node) => {
              const model: any = modelOf(node.uid);
              return {
                uid: node.uid,
                name: node.label,
                kind: node.kind as 'collectionType' | 'singleType',
                draftAndPublish: model?.options?.draftAndPublish === true,
                localized: model?.pluginOptions?.i18n?.localized === true,
                fields: fieldsOf(node),
              };
            }),
          components: nodes
            .filter((node) => node.kind === 'component')
            .map((node) => ({ uid: node.uid, name: node.label, fields: fieldsOf(node) })),
          links: graph.edges
            .filter((edge) => wanted(edge.from) || wanted(edge.to))
            .map(({ from, field, to, kind, many }) => ({
              from,
              field,
              to,
              kind,
              many: many === true,
            })),
          unknown: (asked ?? []).filter((uid) => !present.has(uid)),
        });
      },
  });
};
