import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { createIntl } from 'react-intl';
import { describe, expect, it } from 'vitest';

import { PLUGIN_ID } from '../pluginId';
import { prefixTranslations } from '../utils/getTranslation';

const here = __dirname;
const srcDir = join(here, '..');

const load = (locale: string): Record<string, string> =>
  JSON.parse(readFileSync(join(here, `${locale}.json`), 'utf8'));

const en = load('en');
const locales = readdirSync(here)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.replace(/\.json$/, ''));

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [path] : [];
  });

/** The arguments a message takes, so a translation cannot drop or rename one. */
const argumentsOf = (message: string): string[] =>
  [...new Set([...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map((match) => match[1]))].sort();

it('ships English and Russian', () => {
  expect(locales).toEqual(expect.arrayContaining(['en', 'ru']));
});

describe.each(locales.filter((locale) => locale !== 'en'))('%s.json', (locale) => {
  const messages = load(locale);

  it('has exactly the keys en.json has', () => {
    expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort());
  });

  it('takes the same arguments as English in every message', () => {
    for (const key of Object.keys(en)) {
      expect({ key, args: argumentsOf(messages[key] ?? '') }).toEqual({
        key,
        args: argumentsOf(en[key]),
      });
    }
  });
});

describe.each(locales)('every message in %s.json', (locale) => {
  it('parses and formats', () => {
    const errors: unknown[] = [];
    const intl = createIntl({
      locale,
      defaultLocale: 'en',
      messages: prefixTranslations(load(locale)),
      onError: (error) => errors.push(error),
    });
    const values = {
      count: 3,
      localeCount: 5,
      fields: 'title',
      locales: 'en, ru',
      names: 'Jane Doe',
      subject: 'Edited',
      origin: 'Edited',
      when: 'now',
      user: 'Jane',
      label: 'Roles',
      values: 'Editor',
      kind: 'Administrator',
      id: 1,
      name: 'Jane',
      b: (chunks: unknown[]) => chunks.join(''),
    };
    for (const key of Object.keys(load(locale))) {
      intl.formatMessage({ id: `${PLUGIN_ID}.${key}` }, values);
    }
    expect(errors).toEqual([]);
  });
});

it('has every translation id used in the admin code in en.json', () => {
  const used = sourceFiles(srcDir).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/getTranslation\(\s*'([^']+)'/g)].map((m) => m[1])
  );
  expect(used.length).toBeGreaterThan(0);
  expect(used.filter((id) => !(id in en))).toEqual([]);
});
