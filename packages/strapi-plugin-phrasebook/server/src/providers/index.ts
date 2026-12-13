import { assertSameMarkup, MarkupError } from '../text/markup';
import type { PhrasebookConfig, Provider, TranslationRequest } from '../types';
import { createAnthropic } from './anthropic';
import { createDeepl } from './deepl';
import { ProviderError } from './errors';
import { createOpenAi } from './openai';

export { ProviderError } from './errors';

const PROVIDERS = { deepl: createDeepl, anthropic: createAnthropic, openai: createOpenAi };

/** Small enough for one answer, big enough to carry context. */
const MAX_SEGMENTS = 50;
const MAX_CHARACTERS = 12_000;
const CONCURRENCY = 3;

/** Why translating cannot start yet, or null when it can. */
export const missingSetup = (config: PhrasebookConfig): string | null => {
  if (!config.provider) return 'No translation provider is configured.';
  if (!config.apiKey && config.provider !== 'openai') return 'The provider has no API key.';
  return null;
};

const inBatches = (segments: string[]): string[][] => {
  const batches: string[][] = [];
  let size = Infinity;

  for (const segment of segments) {
    if (size + segment.length > MAX_CHARACTERS || batches.at(-1)!.length >= MAX_SEGMENTS) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1)!.push(segment);
    size += segment.length;
  }
  return batches;
};

const brokenIndexes = (segments: string[], translations: string[]): number[] =>
  segments.flatMap((segment, index) => {
    try {
      assertSameMarkup(segment, translations[index]);
      return [];
    } catch (error) {
      if (error instanceof MarkupError) return [index];
      throw error;
    }
  });

const translateBatch = async (
  provider: Provider,
  request: TranslationRequest
): Promise<string[]> => {
  const translations = await provider(request);
  const broken = brokenIndexes(request.segments, translations);
  if (broken.length === 0) return translations;

  // One more try, for those segments alone. Models drop a tag now and then and
  // rarely twice; past that it is a fault to report, not to paper over.
  const segments = broken.map((index) => request.segments[index]);
  const again = await provider({ ...request, segments });
  if (brokenIndexes(segments, again).length > 0) {
    throw new ProviderError('The translation lost some of the formatting, so it was not used.');
  }
  broken.forEach((index, position) => {
    translations[index] = again[position];
  });
  return translations;
};

/** Translates every segment, or throws. There is no partial result. */
export const translateSegments = async (
  config: PhrasebookConfig,
  request: TranslationRequest
): Promise<string[]> => {
  const provider = PROVIDERS[config.provider!](config);

  // The same label on ten buttons is paid for once, and comes back the same.
  const unique = [...new Set(request.segments)];
  const batches = inBatches(unique);
  const results: string[][] = [];

  for (let at = 0; at < batches.length; at += CONCURRENCY) {
    results.push(
      ...(await Promise.all(
        batches
          .slice(at, at + CONCURRENCY)
          .map((segments) => translateBatch(provider, { ...request, segments }))
      ))
    );
  }

  const translations = new Map(results.flat().map((text, index) => [unique[index], text]));
  return request.segments.map((segment) => translations.get(segment)!);
};
