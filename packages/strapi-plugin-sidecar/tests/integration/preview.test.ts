import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const PAGE = 'api::page.page';
const NOTE = 'api::note.note';
const HOME = 'api::home.home';
const PASSWORD = 'Testing123';
const ADMIN = 'https://cms.example.com';

let app: TestStrapiInstance;
let server: http.Server;
let site: http.Server;
let base: string;
let siteUrl: string;
const tokens: Record<string, string> = {};
/** What the site was asked for, and with which cookie. */
let visits: string[] = [];

const listen = async (handler: http.RequestListener): Promise<[http.Server, string]> => {
  const created = http.createServer(handler);
  await new Promise<void>((resolve) => created.listen(0, '127.0.0.1', resolve));
  return [created, `http://127.0.0.1:${(created.address() as AddressInfo).port}`];
};

const request = async (who: string | null, route: string, query: Record<string, string> = {}) => {
  const response = await fetch(`${base}${route}?${new URLSearchParams(query)}`, {
    headers: who ? { authorization: `Bearer ${tokens[who]}` } : {},
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

const address = (who: string | null, uid: string, query: Record<string, string>) =>
  request(who, `/sidecar/address/${uid}`, query);

const check = async (url: string, origin = ADMIN) => {
  preview({ config: { handler: () => url } });
  const { documentId } = await page('Checked');
  return request('boss', `/sidecar/check/${PAGE}`, { documentId, origin });
};

const preview = (config: unknown) => app.strapi.config.set('admin.preview', config);

/** The address says everything the project's function was told. */
const handler = (uid: string, { documentId, locale, status }: any) =>
  `https://www.example.com/preview?${new URLSearchParams({ uid, documentId, locale: String(locale), status })}`;
const told = (body: any) => Object.fromEntries(new URL(body.data.url).searchParams);

const page = (title: string, locale = 'en', more = {}): Promise<any> =>
  app.strapi.documents(PAGE).create({ data: { title, ...more }, locale });

beforeAll(async () => {
  const type = (singularName: string, pluralName: string, more = {}) => ({
    info: { singularName, pluralName, displayName: singularName },
    options: { draftAndPublish: true },
    attributes: { title: { type: 'string' } },
    ...more,
  });

  app = await createTestStrapi({
    contentTypes: {
      page: type('page', 'pages', { pluginOptions: { i18n: { localized: true } } }),
      note: type('note', 'notes', { options: { draftAndPublish: false } }),
      home: type('home', 'homes', { kind: 'singleType' }),
    },
    locales: [
      { code: 'en', name: 'English (en)' },
      { code: 'pl', name: 'Polish (pl)' },
    ],
    plugins: { sidecar: { enabled: true, resolve: PLUGIN_ROOT } },
  });

  const { strapi } = app;
  strapi.server.mount();
  [server, base] = await listen(strapi.server.app.callback());

  [site, siteUrl] = await listen((req, res) => {
    visits.push(`${req.url} ${req.headers.cookie ?? '-'}`);
    const answers: Record<string, [number, Record<string, string | string[]>]> = {
      '/fine': [200, {}],
      '/denied': [200, { 'x-frame-options': 'DENY' }],
      '/listed': [200, { 'content-security-policy': `frame-ancestors ${ADMIN}` }],
      '/broken': [500, {}],
      '/circle': [302, { location: '/circle' }],
      '/enter': [307, { location: '/draft', 'set-cookie': ['draft=on; Path=/; HttpOnly', 'b=2'] }],
      '/draft': [req.headers.cookie?.includes('draft=on') ? 200 : 404, {}],
    };
    const [status, headers] = answers[req.url ?? ''] ?? [404, {}];
    res.writeHead(status, headers).end('<h1>Site</h1>');
  });

  const READ = 'plugin::content-manager.explorer.read';
  const role = async (name: string, permissions: any[]) => {
    const created = await strapi.service('admin::role').create({ name, description: 'x' });
    await strapi.service('admin::role').assignPermissions(
      created.id,
      permissions.map((permission) => ({ action: READ, conditions: [], ...permission }))
    );
    return created;
  };
  const properties = { fields: ['title'], locales: ['en'] };
  const roles = {
    boss: await strapi.service('admin::role').getSuperAdmin(),
    english: await role('English', [{ subject: PAGE, properties }]),
    own: await role('Own', [{ subject: PAGE, properties, conditions: ['admin::is-creator'] }]),
    nobody: await role('Nobodies', []),
  };
  for (const [name, { id }] of Object.entries(roles)) {
    const email = `${name}@example.com`;
    await strapi
      .service('admin::user')
      .create({ email, firstname: name, isActive: true, password: PASSWORD, roles: [id] });
    const response = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    tokens[name] = ((await response.json()) as any).data.token;
  }
}, 120_000);

afterAll(async () => {
  for (const running of [server, site]) {
    await new Promise((resolve) => (running ? running.close(resolve) : resolve(null)));
  }
  await app?.destroy();
});

beforeEach(async () => {
  visits = [];
  preview({ enabled: true, config: { handler } });
  for (const uid of [PAGE, NOTE, HOME]) await app.strapi.db.query(uid).deleteMany({});
});

describe('the address of an entry', () => {
  it("comes from the project's own function", async () => {
    const { documentId } = await page('Hello');
    const { status, body } = await address('boss', PAGE, { documentId, locale: 'en' });
    expect(status).toBe(200);
    expect(body.data.state).toBe('ready');
    expect(told(body)).toEqual({ uid: PAGE, documentId, locale: 'en', status: 'draft' });
  });

  it('can be the published page', async () => {
    const { documentId } = await page('Hello');
    const query = { documentId, locale: 'en', status: 'published' };
    expect((await address('boss', PAGE, query)).status).toBe(404);

    await app.strapi.documents(PAGE).publish({ documentId, locale: 'en' });
    expect(told((await address('boss', PAGE, query)).body).status).toBe('published');
  });

  it('is always the published one for a type without drafts', async () => {
    const { documentId } = await app.strapi.documents(NOTE).create({ data: { title: 'Note' } });
    const { body } = await address('boss', NOTE, { documentId, status: 'draft' });
    expect(told(body)).toMatchObject({ uid: NOTE, status: 'published' });
  });

  it('works for a single type', async () => {
    const { documentId } = await app.strapi.documents(HOME).create({ data: { title: 'Home' } });
    const { body } = await address('boss', HOME, { documentId });
    expect(told(body)).toMatchObject({ uid: HOME, documentId, status: 'draft' });
  });

  it('may be worked out slowly, and may be relative', async () => {
    preview({ config: { handler: async () => '/preview' } });
    const { documentId } = await page('Hello');
    const { body } = await address('boss', PAGE, { documentId });
    expect(body.data).toEqual({ state: 'ready', url: '/preview' });
  });

  it('says what is missing', async () => {
    const { documentId } = await page('Hello');
    const state = async (config: unknown) => {
      preview(config);
      return (await address('boss', PAGE, { documentId })).body.data;
    };
    expect(await state(undefined)).toEqual({ state: 'setup' });
    expect(await state({ enabled: true, config: {} })).toEqual({ state: 'setup' });
    expect(await state({ enabled: false })).toEqual({ state: 'none' });
    expect(await state({ config: { handler: () => undefined } })).toEqual({ state: 'none' });
    expect(await state({ config: { handler: () => 'javascript:alert(1)' } })).toEqual({
      state: 'failed',
    });
    const handlerThatThrows = () => {
      throw new Error('secret detail');
    };
    expect(await state({ config: { handler: handlerThatThrows } })).toEqual({ state: 'failed' });
  });

  it('refuses a request that makes no sense', async () => {
    const { documentId } = await page('Hello');
    expect((await address('boss', 'api::nope.nope', { documentId })).status).toBe(400);
    expect((await address('boss', PAGE, {})).status).toBe(400);
    expect((await address('boss', PAGE, { documentId: 'nope' })).status).toBe(404);
  });
});

describe('who may have it', () => {
  it('only somebody who may read the entry', async () => {
    const { documentId } = await page('Hello');
    expect((await address(null, PAGE, { documentId, locale: 'en' })).status).toBe(401);
    expect((await address('nobody', PAGE, { documentId, locale: 'en' })).status).toBe(404);
    expect((await address('english', PAGE, { documentId, locale: 'en' })).status).toBe(200);
  });

  it('in that language', async () => {
    const { documentId } = await page('Hello');
    await app.strapi.documents(PAGE).update({ documentId, locale: 'pl', data: { title: 'Cześć' } });
    expect((await address('boss', PAGE, { documentId, locale: 'pl' })).status).toBe(200);
    expect((await address('english', PAGE, { documentId, locale: 'pl' })).status).toBe(404);
  });

  it('under the conditions of their role', async () => {
    const author = await app.strapi.db
      .query('admin::user')
      .findOne({ where: { email: 'own@example.com' } });
    const theirs = await page('Theirs', 'en', { createdBy: author.id });
    const other = await page('Other');
    const ask = (documentId: string) => address('own', PAGE, { documentId, locale: 'en' });
    expect((await ask(theirs.documentId)).status).toBe(200);
    expect((await ask(other.documentId)).status).toBe(404);
  });

  it('and the check follows the same rule, without visiting the site', async () => {
    preview({ config: { handler: () => `${siteUrl}/fine` } });
    const { documentId } = await page('Hello');
    const query = { documentId, locale: 'en', origin: ADMIN };
    expect((await request('nobody', `/sidecar/check/${PAGE}`, query)).status).toBe(404);
    expect((await request(null, `/sidecar/check/${PAGE}`, query)).status).toBe(401);
    expect(visits).toEqual([]);
  });
});

describe('asking the site whether it may be framed', () => {
  it.each([
    ['/fine', { result: 'ok' }],
    ['/listed', { result: 'ok' }],
    ['/denied', { result: 'blocked', header: 'X-Frame-Options', value: 'DENY' }],
    ['/broken', { result: 'status', status: 500 }],
    ['/circle', { result: 'unreachable' }],
  ])('%s', async (route, expected) => {
    expect((await check(`${siteUrl}${route}`)).body.data).toEqual(expected);
  });

  it('says when nobody answers', async () => {
    // Port 9 is for throwing things away, and nothing listens there.
    expect((await check('http://127.0.0.1:9/')).body.data).toEqual({ result: 'unreachable' });
  });

  it('follows the site into its draft mode, cookies included', async () => {
    expect((await check(`${siteUrl}/enter`)).body.data).toEqual({ result: 'ok' });
    expect(visits).toEqual(['/enter -', '/draft draft=on; b=2']);
  });

  it('needs to know where the admin is', async () => {
    expect((await check(`${siteUrl}/fine`, 'nonsense')).status).toBe(400);
    expect((await check(`${siteUrl}/fine`, 'data:text/html,x')).status).toBe(400);
    expect(visits).toEqual([]);
  });
});
