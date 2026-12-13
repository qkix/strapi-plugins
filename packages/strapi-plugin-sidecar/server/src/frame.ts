/**
 * Whether a page lets the admin show it in a frame.
 *
 * A browser that refuses to frame a page shows an empty box and tells the page
 * around it nothing, so the only way to say why is to ask the site ourselves.
 */

export type FrameCheck =
  | { result: 'ok' }
  | { result: 'unreachable' }
  | { result: 'status'; status: number }
  | { result: 'blocked'; header: string; value: string };

const MAX_REDIRECTS = 5;
const TIMEOUT = 5000;

const DEFAULT_PORTS: Record<string, string> = { 'http:': '80', 'https:': '443' };
const portOf = (url: URL) => url.port || DEFAULT_PORTS[url.protocol];

/** A source may always be reached over something safer than it asks for. */
const schemeAllows = (wanted: string, actual: string) =>
  wanted === actual || (wanted === 'http:' && actual === 'https:');

const sourceAllows = (source: string, page: URL, admin: URL): boolean => {
  const text = source.toLowerCase();
  if (text === '*') return true;
  if (text === "'self'") return page.origin === admin.origin;
  if (/^[a-z][a-z0-9+.-]*:$/.test(text)) return schemeAllows(text, admin.protocol);

  const match = /^(?:([a-z][a-z0-9+.-]*:)\/\/)?(\*|(?:\*\.)?[^:/]+)(?::(\d+|\*))?(?:\/.*)?$/.exec(
    text
  );
  if (!match) return false;
  const [, scheme = page.protocol, host, port] = match;

  if (!schemeAllows(scheme, admin.protocol)) return false;
  if (host.startsWith('*.')) {
    if (!admin.hostname.endsWith(host.slice(1))) return false;
  } else if (host !== '*' && host !== admin.hostname) {
    return false;
  }
  if (port === '*') return true;
  return port ? port === portOf(admin) : portOf(admin) === DEFAULT_PORTS[admin.protocol];
};

const ancestorsIn = (policy: string): string[] | null => {
  for (const directive of policy.split(';')) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (name.toLowerCase() === 'frame-ancestors') return sources;
  }
  return null;
};

/** What the headers of a page say about being shown inside `admin`. */
export const readHeaders = (headers: Headers, page: URL, admin: URL): FrameCheck => {
  // Several policies arrive joined with a comma, and every one of them must agree.
  const lists = (headers.get('content-security-policy') ?? '')
    .split(',')
    .map(ancestorsIn)
    .filter((sources): sources is string[] => sources !== null);

  for (const sources of lists) {
    if (!sources.some((source) => sourceAllows(source, page, admin))) {
      return {
        result: 'blocked',
        header: 'Content-Security-Policy',
        value: ['frame-ancestors', ...sources].join(' '),
      };
    }
  }
  // Browsers ignore the old header on a page that has the new one.
  if (lists.length > 0) return { result: 'ok' };

  const old = headers.get('x-frame-options');
  const values = (old ?? '').split(',').map((value) => value.trim().toLowerCase());
  if (values.includes('deny') || (values.includes('sameorigin') && page.origin !== admin.origin)) {
    return { result: 'blocked', header: 'X-Frame-Options', value: old as string };
  }
  return { result: 'ok' };
};

/** Opens the address the way the frame would, with the cookies it is given on the way. */
export const checkFrame = async (address: string, adminOrigin: string): Promise<FrameCheck> => {
  const admin = new URL(adminOrigin);
  const cookies = new Map<string, Map<string, string>>();
  let page = new URL(address, admin);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const jar = cookies.get(page.origin) ?? new Map<string, string>();
      cookies.set(page.origin, jar);

      const response = await fetch(page, {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT),
        headers: {
          accept: 'text/html',
          ...(jar.size ? { cookie: [...jar].map((pair) => pair.join('=')).join('; ') } : {}),
        },
      });
      // Only the headers matter, and a page can be long.
      await response.body?.cancel();

      for (const cookie of response.headers.getSetCookie()) {
        const [pair] = cookie.split(';');
        const at = pair.indexOf('=');
        if (at > 0) jar.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
      }

      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        page = new URL(location, page);
        continue;
      }

      const headers = readHeaders(response.headers, page, admin);
      if (headers.result !== 'ok') return headers;
      return response.status >= 400
        ? { result: 'status', status: response.status }
        : { result: 'ok' };
    }
  } catch {
    return { result: 'unreachable' };
  }
  // Going round in circles is as good as not answering.
  return { result: 'unreachable' };
};
