import { PLUGIN_ID } from '../pluginId';

/**
 * The runtime id of a message: `rewind.<key>`.
 *
 * The JSON files under translations/ hold the keys without the prefix, the way
 * Strapi's own plugins ship them, and registerTrads adds it on the way in.
 */
export const getTranslation = (id: string): string => `${PLUGIN_ID}.${id}`;

export const prefixTranslations = (data: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(data).map(([key, value]) => [getTranslation(key), value]));
