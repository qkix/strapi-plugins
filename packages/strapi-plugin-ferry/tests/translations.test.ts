import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * The admin translations, checked without booting anything.
 *
 * Two ways a translation file goes wrong without anyone noticing: a key added
 * to the code but never to the files (the English default hides it), and a
 * language file that drifts from English as messages come and go.
 */

const ADMIN_SRC = join(__dirname, '..', 'admin', 'src');
const TRANSLATIONS = join(ADMIN_SRC, 'translations');

const load = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(join(TRANSLATIONS, `${locale}.json`), 'utf8'));

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });

/** Every id the source asks for, through `t('id', ...)` or `getTranslation('id')`. */
const usedIds = (): Set<string> => {
  const ids = new Set<string>();
  const pattern = /\b(?:t|getTranslation)\(\s*'([^']+)'/g;

  for (const file of sources(ADMIN_SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(pattern)) ids.add(match[1]);
  }

  return ids;
};

/** The names of the arguments a message takes, e.g. `count` and `filename`. */
const argumentsOf = (message: string): string[] =>
  [...new Set([...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((match) => match[1]))].sort();

const en = load('en');
const locales = readdirSync(TRANSLATIONS)
  .filter((name) => name.endsWith('.json'))
  .map((name) => name.replace(/\.json$/, ''));

describe('admin translations', () => {
  it('ships English and Russian', () => {
    expect(locales).toEqual(expect.arrayContaining(['en', 'ru']));
  });

  it('has an English message for every id the admin uses', () => {
    const missing = [...usedIds()].filter((id) => !(id in en));
    expect(missing).toEqual([]);
  });

  it('has no English message that nothing uses', () => {
    const used = usedIds();
    const unused = Object.keys(en).filter((id) => !used.has(id));
    expect(unused).toEqual([]);
  });

  it.each(locales.filter((locale) => locale !== 'en'))(
    '%s has exactly the English keys',
    (locale) => {
      expect(Object.keys(load(locale)).sort()).toEqual(Object.keys(en).sort());
    }
  );

  it.each(locales.filter((locale) => locale !== 'en'))(
    '%s takes the same arguments as English',
    (locale) => {
      const messages = load(locale);
      const mismatched = Object.keys(en).filter(
        (id) => argumentsOf(messages[id] ?? '').join() !== argumentsOf(en[id]).join()
      );
      expect(mismatched).toEqual([]);
    }
  );

  it('has no empty messages', () => {
    for (const locale of locales) {
      const empty = Object.entries(load(locale)).filter(([, value]) => !value.trim());
      expect(empty, locale).toEqual([]);
    }
  });
});
