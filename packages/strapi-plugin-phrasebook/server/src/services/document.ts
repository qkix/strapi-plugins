import type { Core } from '@strapi/strapi';

import { translateBlocks } from '../text/blocks';
import { translateMarkdown } from '../text/markdown';
import { translatePlain } from '../text/plain';
import type { TextContext } from '../text/plain';
import { BETTER_BLOCKS, UPLOAD_FILE } from '../uids';

/** What the schema says about a document, and how to carry it across locales. */

type Data = Record<string, any>;

interface Attribute {
  type: string;
  customField?: string;
  component?: string;
  components?: string[];
  repeatable?: boolean;
  multiple?: boolean;
  relation?: string;
  target?: string;
  inversedBy?: string;
  mappedBy?: string;
}

/** A hand-written schema can nest components in a circle. */
const MAX_DEPTH = 10;

export type ExistsInLocale = (uid: string, documentIds: string[]) => Promise<Set<string>>;

const isMedia = (attribute: Attribute): boolean =>
  attribute.type === 'media' || attribute.target === UPLOAD_FILE;

const isMany = (attribute: Attribute): boolean => (attribute.relation ?? '').endsWith('Many');

/** Belongs to one document at a time, so giving it to a second takes it away. */
const isExclusive = (attribute: Attribute): boolean =>
  (attribute.relation ?? '').startsWith('oneTo') &&
  Boolean(attribute.inversedBy ?? attribute.mappedBy);

const documentService = ({ strapi }: { strapi: Core.Strapi }) => {
  const attributesOf = (uid: string): [string, Attribute][] =>
    Object.entries(((strapi.getModel(uid as never) as any)?.attributes ?? {}) as Data);

  const isLocalized = (uid: string): boolean =>
    (strapi.getModel(uid as never) as any)?.pluginOptions?.i18n?.localized === true;

  const self = {
    isLocalized,

    /**
     * The fields that differ from one locale to the next.
     *
     * Asked of i18n rather than read off the schema, because it also counts the
     * types that are per-locale whatever their options say. The rest belong to
     * every locale at once, and Strapi keeps them in step by itself.
     */
    localizedFields(uid: string): string[] {
      const model = strapi.getModel(uid as never);
      const shared = new Set<string>(
        strapi.plugin('i18n').service('content-types').getNonLocalizedAttributes(model)
      );
      const managed = new Set(['locale', 'localizations', 'createdBy', 'updatedBy', 'publishedAt']);

      return attributesOf(uid)
        .filter(
          ([name, attribute]) =>
            !shared.has(name) && !managed.has(name) && attribute.type !== 'password'
        )
        .map(([name]) => name);
    },

    /** Spelled out from the schema: `populate: '*'` stops one level down. */
    populateFor(uid: string, depth = 0): Data {
      const populate: Data = {};
      if (depth > MAX_DEPTH) return populate;

      for (const [name, attribute] of attributesOf(uid)) {
        if (isMedia(attribute)) {
          populate[name] = { fields: ['id'] };
        } else if (attribute.type === 'relation' && attribute.target?.startsWith('admin::')) {
          continue;
        } else if (attribute.type === 'relation' && attribute.target) {
          if (name !== 'localizations') populate[name] = { fields: ['documentId'] };
        } else if (attribute.type === 'component') {
          populate[name] = { populate: self.populateFor(attribute.component!, depth + 1) };
        } else if (attribute.type === 'dynamiczone') {
          populate[name] = {
            on: Object.fromEntries(
              (attribute.components ?? []).map((component) => [
                component,
                { populate: self.populateFor(component, depth + 1) },
              ])
            ),
          };
        }
      }
      return populate;
    },

    /** Translates one field's value, whatever it is made of. */
    translateField(
      uid: string,
      name: string,
      value: unknown,
      context: TextContext,
      skip: Set<string>
    ): unknown {
      const attribute = attributesOf(uid).find(([key]) => key === name)?.[1];
      if (!attribute || value === null || value === undefined || skip.has(`${uid}.${name}`)) {
        return value;
      }

      const translateComponent = (component: string, entry: Data): Data =>
        Object.fromEntries(
          Object.entries(entry).map(([key, nested]) => [
            key,
            self.translateField(component, key, nested, context, skip),
          ])
        );

      if (attribute.customField === BETTER_BLOCKS || attribute.type === 'blocks') {
        return translateBlocks(value, context);
      }
      if (attribute.type === 'string' || attribute.type === 'text') {
        return translatePlain(String(value), context);
      }
      if (attribute.type === 'richtext') {
        return translateMarkdown(String(value), context);
      }
      if (attribute.type === 'component') {
        return Array.isArray(value)
          ? value.map((entry) => translateComponent(attribute.component!, entry))
          : translateComponent(attribute.component!, value as Data);
      }
      if (attribute.type === 'dynamiczone') {
        return (value as Data[]).map((entry) => translateComponent(entry.__component, entry));
      }
      return value;
    },

    /**
     * A field as it was read, turned into something that can be written to
     * another locale.
     *
     * Component ids go, or the two locales would share a row. Relations to a
     * document that has no version in the target locale go too, because Strapi
     * refuses the whole write over a single one - each is reported instead.
     */
    async toInput(
      uid: string,
      name: string,
      value: any,
      exists: ExistsInLocale,
      dropped: string[],
      path = name
    ): Promise<unknown> {
      const attribute = attributesOf(uid).find(([key]) => key === name)?.[1];
      if (!attribute || value === null || value === undefined) return value;

      const component = async (componentUid: string, entry: Data, at: string): Promise<Data> => {
        const out: Data = entry.__component ? { __component: entry.__component } : {};
        for (const [key, nested] of Object.entries(entry)) {
          if (key === 'id' || key === '__component') continue;
          const input = await self.toInput(
            componentUid,
            key,
            nested,
            exists,
            dropped,
            `${at}.${key}`
          );
          if (input !== undefined) out[key] = input;
        }
        return out;
      };

      if (isMedia(attribute)) {
        return Array.isArray(value) ? value.map((file) => file.id) : value.id;
      }

      if (attribute.type === 'relation') {
        if (!attribute.target || attribute.target.startsWith('admin::')) return undefined;

        const ids: string[] = [value].flat().map((entry: Data) => entry.documentId);
        if (ids.length === 0) return undefined;

        const found =
          isExclusive(attribute) && !isLocalized(attribute.target)
            ? new Set<string>()
            : await exists(attribute.target, ids);
        const kept = ids.filter((id) => found.has(id)).map((documentId) => ({ documentId }));
        if (kept.length < ids.length) dropped.push(path);
        return isMany(attribute) ? kept : (kept[0] ?? null);
      }

      if (attribute.type === 'component') {
        return Array.isArray(value)
          ? Promise.all(
              value.map((entry, index) =>
                component(attribute.component!, entry, `${path}[${index}]`)
              )
            )
          : component(attribute.component!, value, path);
      }
      if (attribute.type === 'dynamiczone') {
        return Promise.all(
          (value as Data[]).map((entry, index) =>
            component(entry.__component, entry, `${path}[${index}]`)
          )
        );
      }
      return value;
    },

    isBetterBlocks(uid: string, name: string): boolean {
      return attributesOf(uid).find(([key]) => key === name)?.[1].customField === BETTER_BLOCKS;
    },
  };

  return self;
};

export default documentService;
