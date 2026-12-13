import type { Core } from '@strapi/strapi';

const BETTER_BLOCKS = 'plugin::better-blocks.better-blocks';

type Attribute = {
  type: string;
  customField?: string;
  component?: string;
  components?: string[];
};

export interface BetterBlocksField {
  uid: string;
  /** Where the field sits, e.g. `body` or `sections.text`. */
  path: string;
}

/** Every Better Blocks field of the project's own content types. */
export const findBetterBlocksFields = (
  strapi: Core.Strapi
): BetterBlocksField[] => {
  const walk = (
    attributes: Record<string, Attribute> = {},
    prefix = '',
    seen: string[] = []
  ): string[] =>
    Object.entries(attributes).flatMap(([name, attribute]) => {
      const path = `${prefix}${name}`;
      if (attribute.customField === BETTER_BLOCKS) return [path];

      const components =
        attribute.type === 'component'
          ? [attribute.component!]
          : attribute.type === 'dynamiczone'
            ? (attribute.components ?? [])
            : [];

      // A component may hold itself.
      return components
        .filter((uid) => !seen.includes(uid))
        .flatMap((uid) =>
          walk((strapi.components as any)[uid]?.attributes, `${path}.`, [
            ...seen,
            uid,
          ])
        );
    });

  return Object.entries(strapi.contentTypes)
    .filter(([uid]) => uid.startsWith('api::'))
    .flatMap(([uid, type]) =>
      [...new Set(walk((type as any).attributes))].map((path) => ({
        uid,
        path,
      }))
    );
};
