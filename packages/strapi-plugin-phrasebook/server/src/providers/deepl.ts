import type { PhrasebookConfig, Provider } from '../types';
import { ProviderError } from './errors';
import { postJson } from './http';

/** Languages DeepL only writes in a regional form, and which one to assume. */
const TARGET_DEFAULTS: Record<string, string> = { EN: 'EN-US', PT: 'PT-PT', NO: 'NB' };

const REGIONAL = new Set(['EN-US', 'EN-GB', 'PT-PT', 'PT-BR', 'ZH-HANS', 'ZH-HANT', 'ES-419']);

const targetCode = (locale: string, config: PhrasebookConfig): string => {
  if (config.localeNames[locale]) return config.localeNames[locale];
  const code = locale.toUpperCase();
  if (REGIONAL.has(code)) return code;
  const language = code.split('-')[0];
  return TARGET_DEFAULTS[language] ?? language;
};

/** The language being read is never regional. */
const sourceCode = (locale: string, config: PhrasebookConfig): string => {
  const language = (config.localeNames[locale] ?? locale).split('-')[0].toUpperCase();
  return language === 'NO' ? 'NB' : language;
};

export const createDeepl = (config: PhrasebookConfig): Provider => {
  const host = config.apiKey?.endsWith(':fx')
    ? 'https://api-free.deepl.com'
    : 'https://api.deepl.com';
  const baseUrl = (config.baseUrl ?? host).replace(/\/+$/, '');

  return async ({ segments, sourceLocale, targetLocale }) => {
    const answer = await postJson(
      `${baseUrl}/v2/translate`,
      { authorization: `DeepL-Auth-Key ${config.apiKey}` },
      {
        text: segments,
        source_lang: sourceCode(sourceLocale, config),
        target_lang: targetCode(targetLocale, config),
        tag_handling: 'xml',
        tag_handling_version: 'v2',
        ignore_tags: ['k'],
        non_splitting_tags: ['g', 'x', 'k'],
      }
    );

    const translations: unknown[] = answer?.translations ?? [];
    if (translations.length !== segments.length) {
      throw new ProviderError('DeepL returned a different number of texts than it was given.');
    }
    return translations.map((entry: any) => String(entry?.text ?? ''));
  };
};
