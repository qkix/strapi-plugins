import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

/**
 * Signpost's own MCP tools, over real HTTP and with tokens of real admin users,
 * because what matters most here is what a limited token is refused.
 */

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const PAGE = 'api::page.page';
const REDIRECT = 'plugin::signpost.redirect';

let app: TestStrapiInstance;
let server: http.Server;
let url: string;

/** Tokens by what they may do. */
const tokens: Record<string, string> = {};

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

const rpc = async (token: string, method: string, params: Record<string, unknown> = {}) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = await response.text();
  const message = JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? body);
  await settle();
  return message;
};

/** The result, or the text of the refusal. */
const call = async (who: string, name: string, args: Record<string, unknown> = {}) => {
  const message = await rpc(tokens[who], 'tools/call', { name, arguments: args });
  if (message.error) return { refused: message.error.message as string };
  if (message.result.isError) return { refused: message.result.content[0].text as string };
  return message.result.structuredContent;
};

const toolNames = async (who: string): Promise<string[]> =>
  (await rpc(tokens[who], 'tools/list')).result.tools
    .map((tool: { name: string }) => tool.name)
    .filter((name: string) => name.startsWith('signpost_'))
    .sort();

const rows = async (): Promise<string[]> =>
  (await app.strapi.db.query(REDIRECT).findMany({ orderBy: { id: 'asc' } })).map(
    (row: any) =>
      `${row.source} ${row.target} ${row.status} ${row.origin}${row.enabled ? '' : ' off'}`
  );

const add = (source: string, target: string, more = {}) =>
  app.strapi
    .plugin('signpost')
    .service('redirects')
    .save({ source, target, status: 301, enabled: true, ...more });

beforeAll(async () => {
  app = await createTestStrapi({
    contentTypes: {
      page: {
        info: { singularName: 'page', pluralName: 'pages', displayName: 'Page' },
        attributes: { slug: { type: 'string' } },
      },
    },
    plugins: { signpost: { enabled: true, resolve: PLUGIN_ROOT } },
    serverConfig: { mcp: { enabled: true } },
  } as never);

  const { strapi } = app;
  const superAdmin = await strapi.service('admin::role').getSuperAdmin();
  const { id } = await strapi.service('admin::user').create({
    email: 'mcp@example.com',
    firstname: 'Mcp',
    isActive: true,
    roles: [superAdmin.id],
  });
  const owner = await strapi.db
    .query('admin::user')
    .findOne({ where: { id }, populate: ['roles'] });

  const plugin = (action: string) => ({
    action: `plugin::signpost.${action}`,
    subject: null,
    conditions: [],
    properties: {},
  });
  const grants: Record<string, unknown[]> = {
    manager: [plugin('read'), plugin('manage')],
    reader: [plugin('read')],
    // May add, but not see the list.
    writer: [plugin('manage')],
    // An editor of pages, with nothing in Signpost.
    outsider: ['read', 'create', 'update', 'publish'].map((action) => ({
      action: `plugin::content-manager.explorer.${action}`,
      subject: PAGE,
      conditions: [],
      properties: { fields: ['slug'] },
    })),
  };
  for (const [name, adminPermissions] of Object.entries(grants)) {
    const created = await strapi
      .service('admin::api-token-admin')
      .create({ name, kind: 'admin', lifespan: null, adminPermissions }, owner);
    tokens[name] = created.accessKey;
  }

  strapi.server.mount();
  server = http.createServer(strapi.server.app.callback());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
}, 120_000);

afterAll(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  await app?.destroy();
});

beforeEach(async () => {
  await app.strapi.db.query(REDIRECT).deleteMany({});
});

describe('which tools a token is offered', () => {
  it('follows the two permissions of Signpost', async () => {
    expect(await toolNames('manager')).toEqual([
      'signpost_add_redirect',
      'signpost_list_redirects',
      'signpost_lookup_redirect',
    ]);
    expect(await toolNames('reader')).toEqual([
      'signpost_list_redirects',
      'signpost_lookup_redirect',
    ]);
    expect(await toolNames('writer')).toEqual(['signpost_add_redirect']);
    expect(await toolNames('outsider')).toEqual([]);
  });
});

describe('signpost_list_redirects', () => {
  it('lists newest first, a page at a time', async () => {
    await add('/one', '/two');
    await add('/two', '/three');
    await add('/off', '/elsewhere', { enabled: false, status: 302 });

    const all = await call('reader', 'signpost_list_redirects');
    expect(all.total).toBe(3);
    expect(all.redirects.map((r: any) => [r.source, r.target, r.status, r.enabled])).toEqual([
      ['/off', '/elsewhere', 302, false],
      ['/two', '/three', 301, true],
      ['/one', '/two', 301, true],
    ]);
    // Where a chain ends, so that a client need not follow it by hand.
    expect(all.redirects[2].endsAt).toBe('/three');
    expect(all.redirects[0]).toMatchObject({ origin: 'manual', endsAt: null });
    expect(new Date(all.redirects[0].createdAt).toISOString()).toBe(all.redirects[0].createdAt);

    const page = await call('reader', 'signpost_list_redirects', { page: 2, pageSize: 2 });
    expect(page.redirects.map((r: any) => r.source)).toEqual(['/one']);
    expect(page.total).toBe(3);
  });

  it('searches and filters', async () => {
    await add('/blog/a', '/articles/a');
    await add('/shop', '/store', { enabled: false });

    const found = await call('reader', 'signpost_list_redirects', { search: 'articles' });
    expect(found.redirects.map((r: any) => r.source)).toEqual(['/blog/a']);
    const off = await call('reader', 'signpost_list_redirects', { enabled: false });
    expect(off.redirects.map((r: any) => r.source)).toEqual(['/shop']);
    expect((await call('reader', 'signpost_list_redirects', { origin: 'import' })).total).toBe(0);
  });

  it.each(['writer', 'outsider'])('is refused to %s', async (who) => {
    await add('/secret-launch', '/new');
    const result = await call(who, 'signpost_list_redirects');
    expect(result.refused).toContain('signpost_list_redirects');
    expect(JSON.stringify(result)).not.toContain('secret-launch');
  });
});

describe('signpost_lookup_redirect', () => {
  it('follows a path to where it ends', async () => {
    await add('/one', '/two');
    await add('/two', 'https://example.com/three', { status: 302 });
    await add('/off', '/elsewhere', { enabled: false });

    expect(await call('reader', 'signpost_lookup_redirect', { path: '/one/' })).toEqual({
      redirects: true,
      target: 'https://example.com/three',
      status: 302,
    });
    const nothing = { redirects: false, target: null, status: null };
    expect(await call('reader', 'signpost_lookup_redirect', { path: '/off' })).toEqual(nothing);
    expect(await call('reader', 'signpost_lookup_redirect', { path: '/none' })).toEqual(nothing);
    expect(await call('reader', 'signpost_lookup_redirect', { path: 'no slash' })).toEqual(nothing);
  });

  it.each(['writer', 'outsider'])('is refused to %s', async (who) => {
    await add('/secret-launch', '/new');
    const result = await call(who, 'signpost_lookup_redirect', { path: '/secret-launch' });
    expect(result.refused).toContain('signpost_lookup_redirect');
  });
});

describe('signpost_add_redirect', () => {
  it('adds a redirect that works at once', async () => {
    const result = await call('manager', 'signpost_add_redirect', {
      source: 'https://example.com/Old-Page/',
      target: '/new-page',
    });
    expect(result.redirect).toMatchObject({
      source: '/Old-Page',
      target: '/new-page',
      status: 301,
      enabled: true,
      origin: 'manual',
    });
    expect(await rows()).toEqual(['/Old-Page /new-page 301 manual']);
    expect(await call('manager', 'signpost_lookup_redirect', { path: '/Old-Page' })).toMatchObject({
      target: '/new-page',
    });
  });

  it('can add one that is temporary, or switched off', async () => {
    await call('writer', 'signpost_add_redirect', {
      source: '/sale',
      target: '/',
      status: 302,
      enabled: false,
    });
    expect(await rows()).toEqual(['/sale / 302 manual off']);
  });

  it.each([
    ['a path that already has a redirect', '/taken', '/other', 'already has a redirect'],
    ['a circle', '/b', '/a', 'round in circles'],
    ['a redirect to itself', '/same', '/same', 'round in circles'],
    ['an old address with a query', '/old?x=1', '/new', 'Leave out the part from ?'],
    ['a target that is not an address', '/old', 'javascript:alert(1)', 'starts with /'],
    ['a source that leaves the site', '//evil.example/x', '/new', 'starts with /'],
  ])('refuses %s, and says why', async (_what, source, target, reason) => {
    await add('/taken', '/somewhere');
    await add('/a', '/b');
    const before = await rows();

    const result = await call('manager', 'signpost_add_redirect', { source, target });
    expect(result.refused).toContain(reason);
    expect(await rows()).toEqual(before);
  });

  it('refuses a status that is not a redirect', async () => {
    const result = await call('manager', 'signpost_add_redirect', {
      source: '/old',
      target: '/new',
      status: 200,
    });
    expect(result.refused).toBeTruthy();
    expect(await rows()).toEqual([]);
  });

  it.each(['reader', 'outsider'])('is refused to %s, and adds nothing', async (who) => {
    const result = await call(who, 'signpost_add_redirect', { source: '/old', target: '/new' });
    expect(result.refused).toContain('signpost_add_redirect');
    expect(await rows()).toEqual([]);
  });

  it('offers no way to change or delete a redirect', async () => {
    const names = await toolNames('manager');
    expect(names.filter((name) => /update|delete|remove|import|edit/.test(name))).toEqual([]);
  });
});

describe('without a token', () => {
  it('nothing answers', async () => {
    const message = await rpc('not-a-token', 'tools/list');
    expect(message.result).toBeUndefined();
  });
});
