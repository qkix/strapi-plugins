import * as React from 'react';

import { useFetchClient } from '@strapi/admin/strapi-admin';

import type { Settings } from './analysis/types';
import { PLUGIN_ID } from './pluginId';

const NONE: Settings = { site: '', siteName: '', addresses: {}, fields: {} };

/** They come from `config/plugins`, so they stay the same until Strapi restarts. */
let known: Settings | null = null;

/** Null until they are here. Without them the checks still work, only the address does not. */
export const useSettings = (): Settings | null => {
  const { get } = useFetchClient();
  const [settings, setSettings] = React.useState(known);

  React.useEffect(() => {
    if (known) return undefined;
    let current = true;
    get<{ data: Settings }>(`/${PLUGIN_ID}/settings`)
      .then(({ data }) => {
        known = data.data;
        return known;
      })
      .catch(() => NONE)
      .then((found) => {
        if (current) setSettings(found);
      });
    return () => {
      current = false;
    };
  }, [get]);

  return settings;
};
