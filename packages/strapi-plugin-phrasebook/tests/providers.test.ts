import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { missingSetup, translateSegments } from '../server/src/providers';
import { readAnswer } from '../server/src/providers/prompt';
import type { PhrasebookConfig } from '../server/src/types';
import { startFakeProvider } from './fake-provider';
import type { FakeProvider } from './fake-provider';

let fake: FakeProvider;

beforeAll(async () => {
  fake = await startFakeProvider();
});
afterAll(() => fake.stop());
beforeEach(() => fake.reset());

const config = (extra: Partial<PhrasebookConfig> = {}): PhrasebookConfig => ({
  provider: 'openai',
  model: 'local',
  baseUrl: `${fake.url}/v1`,
  glossary: [],
  skipFields: [],
  localeNames: {},
  ...extra,
});

const run = (segments: string[], extra?: Partial<PhrasebookConfig>, targetLocale = 'pl') =>
  translateSegments(config(extra), { segments, sourceLocale: 'en', targetLocale });

describe('translating segments', () => {
  it('sends a repeated segment once and returns it everywhere', async () => {
    expect(await run(['read more', 'title', 'read more'])).toEqual([
      'READ MORE',
      'TITLE',
      'READ MORE',
    ]);
    expect(JSON.parse(fake.requests[0].body.messages[1].content)).toHaveLength(2);
  });

  it('splits a long document and keeps the order', async () => {
    const segments = Array.from({ length: 170 }, (_, index) => `segment ${index}`);
    expect(await run(segments)).toEqual(segments.map((segment) => segment.toUpperCase()));
    expect(fake.requests).toHaveLength(4);
  });

  it('asks again for a segment that lost its formatting, and only for that one', async () => {
    let calls = 0;
    fake.respondWith((segments) => {
      calls += 1;
      return calls === 1 ? ['fine', 'tag is gone'] : segments;
    });
    expect(await run(['ok', 'a <g id="1">b</g>'])).toEqual(['fine', 'a <g id="1">b</g>']);
    expect(JSON.parse(fake.requests[1].body.messages[1].content)).toHaveLength(1);
  });

  it('gives up when the formatting is lost twice', async () => {
    fake.respondWith((segments) => segments.map(() => 'gone'));
    await expect(run(['a <g id="1">b</g>'])).rejects.toThrow(/formatting/);
  });

  it('refuses an answer with a segment missing', async () => {
    fake.respondWith((segments) => segments.slice(1));
    await expect(run(['one', 'two'])).rejects.toThrow(/left out/);
  });

  it('explains a rejected key without quoting the provider', async () => {
    fake.respondWith(() => ({ status: 401 }));
    await expect(run(['one'])).rejects.toThrow('The provider rejected the API key.');
  });

  it('reads JSON a local model wrapped in a code fence', () => {
    const fenced = '```json\n{"translations":[{"id":1,"text":"a"}]}\n```';
    expect(readAnswer(fenced, 1)).toEqual(['a']);
  });
});

describe('requests', () => {
  it('sends DeepL its key, tags and language codes', async () => {
    await run(['one'], { provider: 'deepl', apiKey: 'secret:fx', baseUrl: fake.url }, 'pt-BR');
    await run(['one'], { provider: 'deepl', apiKey: 'secret', baseUrl: fake.url }, 'de-AT');
    const [brazil, austria] = fake.requests;

    expect(brazil.headers.authorization).toBe('DeepL-Auth-Key secret:fx');
    expect(brazil.body).toMatchObject({
      source_lang: 'EN',
      target_lang: 'PT-BR',
      tag_handling: 'xml',
      ignore_tags: ['k'],
    });
    expect(austria.body.target_lang).toBe('DE');
  });

  it('uses the configured name for a locale', async () => {
    await run(['one'], { localeNames: { pl: 'Polish, informal' } });
    expect(fake.requests[0].body.messages[0].content).toContain('to Polish, informal');
    expect(fake.requests[0].headers.authorization).toBeUndefined();
  });

  it('says what is missing before it can start', () => {
    expect(missingSetup(config({ provider: undefined }))).toMatch(/No translation provider/);
    expect(missingSetup(config({ provider: 'deepl' }))).toMatch(/API key/);
    expect(missingSetup(config())).toBeNull();
  });
});
