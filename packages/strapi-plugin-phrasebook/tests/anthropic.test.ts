import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { translateSegments } from '../server/src/providers';

/** The Messages API as the SDK reads it: a short stream of events. */
let server: http.Server;
let url: string;
let stopReason = 'end_turn';
const bodies: any[] = [];

beforeAll(async () => {
  server = http.createServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    bodies.push({ ...JSON.parse(raw), headers: request.headers });

    const text = JSON.stringify({ translations: [{ id: 1, text: 'cześć' }] });
    const events = [
      {
        type: 'message_start',
        message: {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-opus-5-5',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { stop_reason: stopReason, stop_sequence: null },
        usage: { output_tokens: 5 },
      },
      { type: 'message_stop' },
    ];
    response.setHeader('content-type', 'text/event-stream');
    response.end(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const run = (model?: string) =>
  translateSegments(
    {
      provider: 'anthropic',
      apiKey: 'test-key',
      baseUrl: url,
      model,
      glossary: [],
      skipFields: [],
      localeNames: {},
      instructions: 'Address the reader informally.',
    },
    { segments: ['hello'], sourceLocale: 'en', targetLocale: 'pl' }
  );

it('translates with Claude, with a fallback for declined requests', async () => {
  expect(await run()).toEqual(['cześć']);
  expect(bodies[0]).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', stream: true });
  expect(bodies[0].headers.authorization).toBe('Bearer test-key');
  expect(bodies[0].system).toContain('from English (en) to Polish (pl)');
  expect(bodies[0].system).toContain('Address the reader informally.');
});

it('asks for no fallback from a model that has none', async () => {
  await run('claude-haiku-5-5');
  expect(bodies.at(-1)).not.toHaveProperty('fallbacks');
});

it.each([
  ['refusal', /declined/],
  ['max_tokens', /too long/],
])('reports %s instead of saving half a text', async (reason, message) => {
  stopReason = reason;
  await expect(run()).rejects.toThrow(message);
});
