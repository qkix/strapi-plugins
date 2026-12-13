import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const PAGE = 'api::page.page';
const POST = 'api::post.post';
const NOTE = 'api::note.note';
const REDIRECT = 'plugin::signpost.redirect';
const PASSWORD = 'Testing123';

let app: TestStrapiInstance;
let server: http.Server;
let base: string;
const tokens: Record<string, string> = {};

const settle = () => new Promise((resolve) => setTimeout(resolve, 120));

const request = async (who: string | null, method: string, route: string, body?: unknown) => {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      ...(who ? { authorization: `Bearer ${tokens[who] ?? who}` } : {}),
      'content-type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  await settle();
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

const add = (source: string, target: string, more = {}) =>
  request('boss', 'POST', '/signpost/redirects', { source, target, ...more });

const lookup = async (route: string) =>
  (await request(null, 'GET', `/api/signpost/lookup?path=${encodeURIComponent(route)}`)).body.data;

const rows = async (): Promise<string[]> =>
  (await app.strapi.db.query(REDIRECT).findMany({ orderBy: { id: 'asc' } })).map(
    (row: any) => `${row.source} ${row.target} ${row.origin}${row.enabled ? '' : ' off'}`
  );

beforeAll(async () => {
  const type = (singularName: string, pluralName: string, more = {}) => ({
    info: { singularName, pluralName, displayName: singularName },
    options: { draftAndPublish: true },
    attributes: { slug: { type: 'string' } },
    ...more,
  });
  const localized = { i18n: { localized: true } };

  app = await createTestStrapi({
    contentTypes: {
      page: type('page', 'pages', {
        pluginOptions: localized,
        attributes: { slug: { type: 'string', pluginOptions: localized } },
      }),
      post: type('post', 'posts', { options: { draftAndPublish: false } }),
      note: type('note', 'notes'),
    },
    locales: [
      { code: 'en', name: 'English (en)' },
      { code: 'pl', name: 'Polish (pl)' },
    ],
    plugins: {
      signpost: {
        enabled: true,
        resolve: PLUGIN_ROOT,
        config: { addresses: { [PAGE]: '/{locale}/{slug}', [POST]: '/blog/{slug}' } },
      },
    },
  });

  const { strapi } = app;
  strapi.server.mount();
  server = http.createServer(strapi.server.app.callback());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const role = async (name: string, actions: string[]) => {
    const created = await strapi.service('admin::role').create({ name, description: 'x' });
    await strapi.service('admin::role').assignPermissions(
      created.id,
      actions.map((action) => ({ action, subject: null, conditions: [], properties: {} }))
    );
    return created;
  };
  const roles = {
    boss: await strapi.service('admin::role').getSuperAdmin(),
    reader: await role('Readers', ['plugin::signpost.read']),
    nobody: await role('Nobodies', []),
  };
  for (const [name, { id }] of Object.entries(roles)) {
    const email = `${name}@example.com`;
    await strapi.service('admin::user').create({
      email,
      firstname: name,
      isActive: true,
      password: PASSWORD,
      roles: [id],
    });
    const { body } = await request(null, 'POST', '/admin/login', { email, password: PASSWORD });
    tokens[name] = body.data.token;
  }
}, 120_000);

afterAll(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  await app?.destroy();
});

beforeEach(async () => {
  for (const uid of [PAGE, POST, NOTE, REDIRECT]) await app.strapi.db.query(uid).deleteMany({});
});

describe('a published entry that moves', () => {
  const documents = (uid = PAGE) => app.strapi.documents(uid);
  const published = async (slug: string, locale = 'en') => {
    const { documentId } = await documents().create({ data: { slug }, locale });
    await documents().publish({ documentId, locale });
    await settle();
    return documentId as string;
  };
  const rename = async (documentId: string, slug: string, locale = 'en') => {
    await documents().update({ documentId, locale, data: { slug } });
    await documents().publish({ documentId, locale });
    await settle();
  };

  it('leaves a redirect, once it is published', async () => {
    const id = await published('old');
    await documents().update({ documentId: id, locale: 'en', data: { slug: 'new' } });
    await settle();
    expect(await rows()).toEqual([]);

    await documents().publish({ documentId: id, locale: 'en' });
    await settle();
    expect(await rows()).toEqual(['/en/old /en/new automatic']);
    expect(await lookup('/en/old/')).toEqual({ target: '/en/new', status: 301 });
  });

  it('does so from the Content Manager too', async () => {
    const id = await published('old');
    const { status } = await request(
      'boss',
      'POST',
      `/content-manager/collection-types/${PAGE}/${id}/actions/publish?locale=en`,
      { slug: 'new' }
    );
    expect(status).toBe(200);
    expect(await rows()).toEqual(['/en/old /en/new automatic']);
  });

  it('leads every old address straight to the newest one', async () => {
    const id = await published('a');
    await rename(id, 'b');
    await rename(id, 'c');
    expect(await rows()).toEqual(['/en/a /en/c automatic', '/en/b /en/c automatic']);
  });

  it('can come back', async () => {
    const id = await published('a');
    await rename(id, 'b');
    await rename(id, 'a');
    expect(await rows()).toEqual(['/en/b /en/a automatic']);
    expect(await lookup('/en/a')).toBeNull();
  });

  it('keeps languages apart', async () => {
    const id = await published('a');
    await documents().update({ documentId: id, locale: 'pl', data: { slug: 'a-pl' } });
    await documents().publish({ documentId: id, locale: 'pl' });
    await rename(id, 'b-pl', 'pl');
    expect(await rows()).toEqual(['/pl/a-pl /pl/b-pl automatic']);
  });

  it('moves when a type has no drafts, as soon as it is saved', async () => {
    const { documentId } = await documents(POST).create({ data: { slug: 'x' } });
    await documents(POST).update({ documentId, data: { slug: 'y' } });
    await settle();
    expect(await rows()).toEqual(['/blog/x /blog/y automatic']);
  });

  it('switches off what somebody typed for its new address', async () => {
    await add('/en/new', '/en/old');
    const id = await published('old');
    await rename(id, 'new');
    expect(await rows()).toEqual(['/en/new /en/old manual off', '/en/old /en/new automatic']);
  });

  it('leaves alone what somebody typed for its old address', async () => {
    const id = await published('old');
    await add('/en/old', '/campaign');
    await rename(id, 'new');
    expect(await rows()).toEqual(['/en/old /campaign manual']);
  });

  it('gives its old address up to the next page that wants it', async () => {
    await rename(await published('a'), 'b');
    await published('a');
    expect(await rows()).toEqual([]);
  });

  it('leaves nothing when the publish is rolled back, or the type has no address', async () => {
    const id = await published('old');
    await expect(
      app.strapi.db.transaction(async () => {
        await documents().update({ documentId: id, locale: 'en', data: { slug: 'new' } });
        await documents().publish({ documentId: id, locale: 'en' });
        throw new Error('no');
      })
    ).rejects.toThrow('no');

    const note = await documents(NOTE).create({ data: { slug: 'a' }, status: 'published' });
    await documents(NOTE).update({
      documentId: note.documentId,
      data: { slug: 'b' },
      status: 'published',
    });
    await settle();
    expect(await rows()).toEqual([]);
  });
});

describe('the list', () => {
  it('saves, shows, changes and deletes', async () => {
    const { body } = await add('/żółw/', 'https://example.com/a', { status: 302 });
    expect(body.data).toMatchObject({ source: '/żółw', status: 302, origin: 'manual' });

    const route = `/signpost/redirects/${body.data.id}`;
    expect((await request('boss', 'PUT', route, { enabled: false })).body.data).toMatchObject({
      source: '/żółw',
      target: 'https://example.com/a',
      enabled: false,
    });
    expect(await lookup('/żółw')).toBeNull();

    const search = (text: string) =>
      request('boss', 'GET', `/signpost/redirects?search=${encodeURIComponent(text)}`);
    expect((await search('żół')).body.meta.total).toBe(1);
    expect((await search('zol')).body.meta.total).toBe(0);

    const gone = await request('boss', 'POST', '/signpost/redirects/delete', {
      ids: [body.data.id],
    });
    expect(gone.body.data.deleted).toBe(1);
    expect((await request('boss', 'PUT', route, { enabled: true })).status).toBe(404);
  });

  it('says where a chain ends', async () => {
    await add('/a', '/b');
    await add('/b', '/c', { status: 302 });
    const { body } = await request('boss', 'GET', '/signpost/redirects');
    expect(body.data.map((row: any) => [row.source, row.endsAt])).toEqual([
      ['/b', null],
      ['/a', '/c'],
    ]);
    expect(await lookup('/a')).toEqual({ target: '/c', status: 302 });
  });

  it('refuses the same address twice, and circles', async () => {
    const first = await add('/a', '/b');
    const twice = await add('/a/', '/c');
    expect(twice.status).toBe(400);
    expect(twice.body.error.details.errors[0].path).toEqual(['source']);

    const circle = await add('/b', '/a?x=1');
    expect(circle.status).toBe(400);
    expect(circle.body.error.message).toContain('/b → /a → /b');
    expect((await add('/c', '/c')).status).toBe(400);

    // Off, it does no harm. Switching it on is when it would.
    const off = await add('/b', '/a', { enabled: false });
    expect(off.status).toBe(200);
    const on = await request('boss', 'PUT', `/signpost/redirects/${off.body.data.id}`, {
      enabled: true,
    });
    expect(on.status).toBe(400);

    // Turning one around is not a circle with its own old self.
    const turned = await request('boss', 'PUT', `/signpost/redirects/${first.body.data.id}`, {
      source: '/b2',
      target: '/a',
    });
    expect(turned.status).toBe(200);
  });

  it('holds one redirect per address even when two arrive at once', async () => {
    const answers = await Promise.all([add('/a', '/b'), add('/a', '/c')]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
    expect(await rows()).toHaveLength(1);
  });

  it('is for those who were given it', async () => {
    const list = '/signpost/redirects';
    expect((await request('reader', 'GET', list)).status).toBe(200);
    expect((await request('reader', 'GET', '/signpost/export')).status).toBe(200);
    expect((await request('reader', 'POST', list, { source: '/a', target: '/b' })).status).toBe(
      403
    );
    expect((await request('reader', 'POST', `${list}/delete`, { ids: [1] })).status).toBe(403);
    expect((await request('reader', 'POST', '/signpost/import', { csv: '/a,/b' })).status).toBe(
      403
    );
    expect((await request('nobody', 'GET', list)).status).toBe(403);
    expect((await request(null, 'GET', list)).status).toBe(401);
  });
});

describe('CSV', () => {
  const upload = async (csv: string, dryRun?: boolean) =>
    (await request('boss', 'POST', '/signpost/import', { csv, dryRun })).body.data;

  it('previews first, then saves', async () => {
    await add('/a', '/b');
    await add('/same', '/b');
    const csv = 'source,target\n/a,/c\n/same,/b\n/new,/c\nwrong,/c';
    const expected = {
      added: 1,
      changed: 1,
      unchanged: 1,
      errors: [{ line: 5, message: expect.any(String) }],
    };

    expect(await upload(csv)).toEqual(expected);
    expect(await rows()).toEqual(['/a /b manual', '/same /b manual']);

    expect(await upload(csv, false)).toEqual(expected);
    expect(await rows()).toEqual(['/a /c import', '/same /b manual', '/new /c import']);

    const { body } = await request('boss', 'GET', '/signpost/export');
    expect(await upload(body.data)).toEqual({ added: 0, changed: 0, unchanged: 3, errors: [] });
  });

  it('looks for circles in what there will be, not in what there was', async () => {
    await add('/a', '/b');
    expect((await upload('/b,/a\n/a,/c', false)).errors).toEqual([]);
    expect(await lookup('/b')).toEqual({ target: '/c', status: 301 });

    const { errors, added } = await upload('/x,/y\n/y,/x', false);
    expect(errors).toHaveLength(1);
    expect(added).toBe(1);
  });

  it('takes a big file', async () => {
    const csv = Array.from({ length: 5000 }, (_, i) => `/old-${i},/new-${i}`).join('\n');
    expect((await upload(csv, false)).added).toBe(5000);
    expect(await lookup('/old-4999')).toEqual({ target: '/new-4999', status: 301 });
  });
});

describe('the site', () => {
  it('may ask about one address, and needs a token for all of them', async () => {
    await add('/a', '/b');
    await add('/b', '/ż');
    await add('/off', '/b', { enabled: false });
    expect(await lookup('/a')).toEqual({ target: '/%C5%BC', status: 301 });
    expect(await lookup('/nowhere')).toBeNull();
    expect(await lookup('//evil.example')).toBeNull();
    expect((await request(null, 'GET', '/api/signpost/lookup')).status).toBe(400);

    expect((await request(null, 'GET', '/api/signpost/redirects')).status).toBe(401);
    const { accessKey } = await app.strapi
      .service('admin::api-token')
      .create({ name: 'site', description: '', type: 'read-only', lifespan: null });
    expect((await request(accessKey, 'GET', '/api/signpost/redirects')).body.data).toEqual([
      { source: '/a', target: '/%C5%BC', status: 301 },
      { source: '/b', target: '/%C5%BC', status: 301 },
    ]);
  });
});
