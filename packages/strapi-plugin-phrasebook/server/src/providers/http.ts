import { explainStatus, ProviderError } from './errors';

const TIMEOUT = 5 * 60_000;
const RETRY_AFTER = [1_000, 4_000];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const postJson = async (
  url: string,
  headers: Record<string, string>,
  body: unknown
): Promise<any> => {
  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (cause) {
      throw new ProviderError(explainStatus(undefined), { cause });
    }

    if (response.ok) return response.json();

    const retriable = response.status === 429 || response.status >= 500;
    if (retriable && attempt < RETRY_AFTER.length) {
      await wait(RETRY_AFTER[attempt]);
      continue;
    }
    throw new ProviderError(explainStatus(response.status), {
      cause: new Error((await response.text()).slice(0, 500)),
    });
  }
};
