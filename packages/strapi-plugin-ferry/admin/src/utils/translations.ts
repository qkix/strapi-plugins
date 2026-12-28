import * as React from 'react';

import { useIntl } from 'react-intl';

import { PLUGIN_ID } from '../pluginId';

type Values = Record<string, string | number | boolean | Date | null | undefined>;

/**
 * The runtime key for a message.
 *
 * The JSON files hold bare keys (`export.button`) and the admin sees them under
 * the plugin id (`ferry.export.button`), which is the Strapi convention and the
 * name a project uses to override one in `config.translations`.
 */
export const getTranslation = (id: string): string => `${PLUGIN_ID}.${id}`;

/** Every key of a translation file, prefixed for `registerTrads`. */
export const prefix = (data: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(data).map(([key, value]) => [getTranslation(key), value]));

/**
 * `t(id, defaultMessage, values)` for the plugin's own messages.
 *
 * The English default sits beside every call, so a locale that lacks a key -
 * or a project that ships no file for its language at all - falls back to
 * English rather than to the raw key.
 */
export const useT = () => {
  const { formatMessage } = useIntl();

  return React.useCallback(
    (id: string, defaultMessage: string, values?: Values): string =>
      formatMessage({ id: getTranslation(id), defaultMessage }, values),
    [formatMessage]
  );
};
