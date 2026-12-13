import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { shout } from './fake-translation';

type Responder = (segments: string[], body: any) => string[] | { status: number };

/**
 * A stand-in for the outside world, speaking both DeepL and chat completions.
 *
 * A real server rather than a mocked `fetch`, so the request that is checked is
 * the one that would have been sent.
 */
export const startFakeProvider = async () => {
  const requests: Array<{ url: string; headers: http.IncomingHttpHeaders; body: any }> = [];
  let respond: Responder = (segments) => segments.map(shout);

  const server = http.createServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    requests.push({ url: request.url!, headers: request.headers, body });

    const isDeepl = request.url!.includes('/v2/translate');
    const segments: string[] = isDeepl
      ? body.text
      : JSON.parse(body.messages.at(-1).content).map((entry: { text: string }) => entry.text);
    const answer = respond(segments, body);

    response.setHeader('content-type', 'application/json');
    if (!Array.isArray(answer)) {
      response.statusCode = answer.status;
      response.end('{"message":"no"}');
      return;
    }

    const content = JSON.stringify({
      translations: answer.map((text, index) => ({ id: index + 1, text })),
    });
    response.end(
      JSON.stringify(
        isDeepl
          ? { translations: answer.map((text) => ({ text })) }
          : { choices: [{ finish_reason: 'stop', message: { content } }] }
      )
    );
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    reset: () => {
      requests.length = 0;
      respond = (segments) => segments.map(shout);
    },
    respondWith: (responder: Responder) => {
      respond = responder;
    },
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
};

export type FakeProvider = Awaited<ReturnType<typeof startFakeProvider>>;
