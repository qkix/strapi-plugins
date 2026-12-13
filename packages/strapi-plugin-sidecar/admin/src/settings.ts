import * as React from 'react';

import { PLUGIN_ID } from './pluginId';

/** Remembered in this browser: a preview that closes with every entry is no use. */
export const useSetting = <T extends string | number | boolean>(
  name: string,
  initial: T
): [T, (value: T) => void] => {
  const key = `${PLUGIN_ID}:${name}`;

  const [value, setValue] = React.useState<T>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? 'null');
      return typeof stored === typeof initial ? stored : initial;
    } catch {
      return initial;
    }
  });

  const save = React.useCallback(
    (next: T) => {
      setValue(next);
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Storage can be switched off. Then it lasts until the page is left.
      }
    },
    [key]
  );

  return [value, save];
};
