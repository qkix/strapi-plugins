import type { Data } from './types';

/** `seo.metaTitle`, or `blocks.0.metaTitle` inside a list. */
export const valueAt = (data: unknown, path: string): any =>
  path.split('.').reduce<any>((value, key) => value?.[key], data);

/** Trimmed text, or an empty string for anything that is not text. */
export const textOf = (value: unknown): string =>
  typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

/**
 * `/blog/{slug}` filled in from the form. Null while something in it is empty:
 * half an address is worse than none.
 */
export const fillAddress = (pattern: string, values: Data, locale?: string): string | null => {
  let isComplete = true;
  const path = pattern.replace(/\{([^}]+)\}/g, (_, name: string) => {
    const key = name.trim();
    const value = key === 'locale' ? (values.locale ?? locale) : valueAt(values, key);
    if (typeof value === 'number') return String(value);
    const text = textOf(value);
    if (!text) isComplete = false;
    return text.split('/').map(encodeURIComponent).join('/');
  });
  return isComplete ? path : null;
};
