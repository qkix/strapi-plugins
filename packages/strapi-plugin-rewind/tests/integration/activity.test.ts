import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

/**
 * The activity log, over real HTTP: what people do in the panel and through the
 * API, and what ends up written down about it.
 */

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Installed for the example app, and hoisted - so it is here without being a dependency. */
const USERS_PERMISSIONS = path.dirname(
  createRequire(import.meta.url).resolve('@strapi/plugin-users-permissions/package.json')
);

const ARTICLE = 'api::article.article';
const NOTE = 'api::note.note';
const SILENT = 'api::message.message';
const EVENT = 'plugin::rewind.event';
const VERSION = 'plugin::rewind.version';
const PASSWORD = 'Testing123';
const SECRET = 'Sup3rSecretValue';

let app: TestStrapiInstance;
let server: http.Server;
let base: string;
const sessions: Record<string, string> = {};
const admins: Record<string, any> = {};
let editorRole: any;
let apiToken: string;
let siteUserJwt: string;

const settle = () => new Promise((resolve) => setTimeout(resolve, 120));

const request = async (who: string | null, method: string, route: string, body?: unknown) => {
  const token = who && (sessions[who] ?? who);
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'content-type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  await settle();
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

const login = (email: string, password: string) =>
  request(null, 'POST', '/admin/login', { email, password });

const events = (): Promise<any[]> =>
  app.strapi.db.query(EVENT).findMany({ orderBy: { id: 'asc' } });
const actions = async () => (await events()).map((event) => event.action);

const cm = (uid: string, rest = '') => `/content-manager/collection-types/${uid}${rest}`;

beforeAll(async () => {
  const localized = { i18n: { localized: true } };
  const type = (singularName: string, pluralName: string, more = {}) => ({
    info: { singularName, pluralName, displayName: singularName },
    options: { draftAndPublish: true },
    attributes: { title: { type: 'string' } },
    ...more,
  });
  app = await createTestStrapi({
    contentTypes: {
      article: type('article', 'articles', {
        pluginOptions: localized,
        attributes: { title: { type: 'string', pluginOptions: localized } },
      }),
      note: type('note', 'notes'),
      message: type('message', 'messages'),
    },
    locales: [
      { code: 'en', name: 'English (en)' },
      { code: 'pl', name: 'Polish (pl)' },
    ],
    plugins: {
      'users-permissions': {
        enabled: true,
        resolve: USERS_PERMISSIONS,
        config: { jwtSecret: 'only-for-this-test' },
      },
      rewind: {
        enabled: true,
        resolve: PLUGIN_ROOT,
        config: {
          contentTypes: [ARTICLE],
          trackApiWrites: true,
          activityLog: { enabled: true, ignore: [SILENT] },
        },
      },
    },
    // The generated app has no API routes of its own.
    onRegistered: (strapi) => {
      strapi.server.routes({
        type: 'content-api',
        routes: [
          {
            method: 'POST',
            path: '/articles',
            info: { type: 'content-api' },
            handler: async (ctx: any) => {
              ctx.body = await strapi.documents(ARTICLE).create({ data: ctx.request.body.data });
            },
          },
          {
            method: 'GET',
            path: '/articles',
            info: { type: 'content-api' },
            handler: (ctx: any) => {
              ctx.body = [];
            },
          },
        ],
      });
    },
  } as never);

  const { strapi } = app;
  strapi.server.mount();
  server = http.createServer(strapi.server.app.callback());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const superAdmin = await strapi.service('admin::role').getSuperAdmin();
  editorRole = await strapi.service('admin::role').create({ name: 'Writers', description: 'x' });
  const auditor = await strapi
    .service('admin::role')
    .create({ name: 'Auditors', description: 'x' });
  await strapi
    .service('admin::role')
    .assignPermissions(auditor.id, [
      { action: 'plugin::rewind.activity.read', subject: null, conditions: [], properties: {} },
    ]);
  for (const [name, role] of Object.entries({
    boss: superAdmin,
    writer: editorRole,
    auditor,
  })) {
    admins[name] = await strapi.service('admin::user').create({
      email: `${name}@example.com`,
      firstname: name,
      lastname: 'Test',
      isActive: true,
      password: PASSWORD,
      roles: [(role as any).id],
    });
    sessions[name] = (await login(`${name}@example.com`, PASSWORD)).body.data.token;
  }

  const created = await request('boss', 'POST', '/admin/api-tokens', {
    name: 'Importer',
    description: '',
    type: 'full-access',
    lifespan: null,
  });
  apiToken = created.body.data.accessKey;

  const authenticated = await strapi.db
    .query('plugin::users-permissions.role')
    .findOne({ where: { type: 'authenticated' } });
  const visitor = await strapi.plugin('users-permissions').service('user').add({
    username: 'visitor',
    email: 'visitor@example.com',
    password: PASSWORD,
    provider: 'local',
    confirmed: true,
    role: authenticated.id,
  });
  siteUserJwt = await strapi.plugin('users-permissions').service('jwt').issue({ id: visitor.id });
  // The whole point of one of the tests below.
  expect(visitor.id).toBe(admins.boss.id);
}, 120_000);

afterAll(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  await app?.destroy();
});

beforeEach(async () => {
  for (const uid of [ARTICLE, NOTE, SILENT, VERSION, EVENT]) {
    await app.strapi.db.query(uid).deleteMany({});
  }
});

describe('content', () => {
  const create = async (uid = ARTICLE, title = 'First') =>
    (await request('boss', 'POST', cm(uid), { title })).body.data.documentId as string;

  it('follows an entry from creation to deletion', async () => {
    const id = await create();
    await request('boss', 'PUT', cm(ARTICLE, `/${id}`), { title: 'Second' });
    await request('boss', 'POST', cm(ARTICLE, `/${id}/actions/publish`), { title: 'Third' });
    await request('boss', 'POST', cm(ARTICLE, `/${id}/actions/unpublish`), {});
    await request('boss', 'DELETE', cm(ARTICLE, `/${id}?locale=en`));

    const log = await events();
    expect(log.map((event) => [event.action, event.label])).toEqual([
      ['entry.create', 'First'],
      ['entry.update', 'Second'],
      ['entry.publish', 'Third'],
      ['entry.unpublish', 'Third'],
      ['entry.delete', 'Third'],
    ]);
    for (const event of log) {
      expect(event).toMatchObject({
        contentType: ARTICLE,
        relatedDocumentId: id,
        locale: 'en',
        actorType: 'admin',
        actorId: admins.boss.id,
        actorName: 'boss Test',
        source: 'admin',
      });
    }
  });

  it('points at the version a change made, while there is one', async () => {
    const id = await create();
    await request('boss', 'PUT', cm(ARTICLE, `/${id}`), { title: 'Second' });
    const versions = await app.strapi.db.query(VERSION).findMany({ orderBy: { id: 'asc' } });
    expect((await events()).map((event) => event.versionId)).toEqual(
      versions.map((version: any) => version.id)
    );

    await app.strapi.db.query(VERSION).delete({ where: { id: versions[0].id } });
    const { body } = await request('boss', 'GET', '/rewind/activity');
    expect(body.data.map((row: any) => row.versionId)).toEqual([versions[1].id, null]);
    expect(body.data.every((row: any) => row.exists)).toBe(true);

    await app.strapi.documents(ARTICLE).delete({ documentId: id });
    const after = await request('boss', 'GET', '/rewind/activity');
    expect(after.body.data.some((row: any) => row.exists)).toBe(false);
  });

  it('records a restore as a restore', async () => {
    const id = await create();
    await request('boss', 'PUT', cm(ARTICLE, `/${id}`), { title: 'Second' });
    const [first] = await app.strapi.db.query(VERSION).findMany({ orderBy: { id: 'asc' } });
    await request('boss', 'POST', `/rewind/versions/${first.id}/restore`);
    expect((await events()).slice(2)).toMatchObject([{ action: 'entry.restore', label: 'First' }]);
  });

  it('covers types Rewind keeps no versions of, and leaves out ignored ones', async () => {
    await create(NOTE, 'A note');
    await create(SILENT, 'A message');
    expect(await events()).toMatchObject([{ contentType: NOTE, versionId: null }]);
  });

  it('names every locale of a deletion that took them all', async () => {
    const id = await create();
    await request('boss', 'PUT', cm(ARTICLE, `/${id}?locale=pl`), { title: 'Pierwszy' });
    await app.strapi.documents(ARTICLE).delete({ documentId: id, locale: '*' });
    await settle();
    const last = (await events()).at(-1);
    expect(last).toMatchObject({ action: 'entry.delete', locale: null, actorType: 'server' });
    expect(last.details.locales.sort()).toEqual(['en', 'pl']);
  });

  it('writes nothing for a change that did not happen', async () => {
    const { strapi } = app;
    await strapi.documents(ARTICLE).delete({ documentId: 'nosuchdocument' });
    await strapi.db
      .transaction(async () => {
        await strapi.documents(ARTICLE).create({ data: { title: 'Rolled back' } });
        throw new Error('no');
      })
      .catch(() => {});
    await settle();
    expect(await events()).toEqual([]);
  });

  it('tells a token and a site user from an administrator with the same id', async () => {
    const body = { data: { title: 'From outside' } };
    expect((await request(apiToken, 'POST', '/api/articles', body)).status).toBe(200);
    expect((await request(siteUserJwt, 'POST', '/api/articles', body)).status).toBe(200);

    expect(await events()).toMatchObject([
      { actorType: 'api-token', actorName: 'Importer', source: 'api' },
      { actorType: 'user', actorId: admins.boss.id, actorName: 'visitor', source: 'api' },
    ]);
    const versions = await app.strapi.db.query(VERSION).findMany();
    expect(versions.map((version: any) => version.userId)).toEqual([null, null]);
  });
});

describe('accounts', () => {
  it('records signing in, failing to, and signing out', async () => {
    const token = (await login('writer@example.com', PASSWORD)).body.data.token;
    await login('writer@example.com', SECRET);
    await login(`${SECRET}@example.com`, 'x');
    await request(token, 'POST', '/admin/logout');

    const log = await events();
    expect(log.map(({ action, actorName, label }) => [action, actorName, label])).toEqual([
      ['auth.login', 'writer Test', null],
      ['auth.failure', null, 'writer Test (writer@example.com)'],
      ['auth.failure', null, null],
      ['auth.logout', 'writer Test', null],
    ]);
    expect(JSON.stringify(log)).not.toContain(SECRET);
    sessions.writer = (await login('writer@example.com', PASSWORD)).body.data.token;
  });

  it('records what changed about an administrator, and no values that are secret', async () => {
    const boss = await app.strapi.service('admin::role').getSuperAdmin();
    const added = await request('boss', 'POST', '/admin/users', {
      email: 'new@example.com',
      firstname: 'New',
      lastname: 'Person',
      roles: [editorRole.id],
    });
    const { id } = added.body.data;
    await request('boss', 'PUT', `/admin/users/${id}`, {
      roles: [boss.id],
      password: SECRET,
      isActive: true,
    });
    await request('boss', 'DELETE', `/admin/users/${id}`);

    const log = await events();
    expect(log.map(({ action, label, details }) => ({ action, label, details }))).toEqual([
      {
        action: 'user.create',
        label: 'New Person (new@example.com)',
        details: { roles: ['Writers'] },
      },
      {
        action: 'user.update',
        label: 'New Person (new@example.com)',
        details: {
          changed: ['active', 'password'],
          rolesAdded: ['Super Admin'],
          rolesRemoved: ['Writers'],
        },
      },
      { action: 'user.delete', label: 'New Person (new@example.com)', details: null },
    ]);
    expect(log.every((event) => event.actorName === 'boss Test')).toBe(true);
    expect(JSON.stringify(log)).not.toContain(SECRET);
  });

  it('records one line for saving the permissions of a role', async () => {
    const on = (action: string, fields: string[]) => ({
      action: `plugin::content-manager.explorer.${action}`,
      subject: ARTICLE,
      conditions: [],
      properties: { fields, locales: ['en'] },
    });
    const save = (permissions: unknown[]) =>
      request('boss', 'PUT', `/admin/roles/${editorRole.id}/permissions`, { permissions });

    await save([on('read', ['title']), on('update', ['title'])]);
    await save([on('read', []), on('create', ['title'])]);
    await save([on('read', []), on('create', ['title'])]);

    expect(await events()).toMatchObject([
      {
        action: 'role.permissions',
        label: 'Writers',
        details: { added: [`read ${ARTICLE}`, `update ${ARTICLE}`] },
        actorName: 'boss Test',
      },
      {
        action: 'role.permissions',
        details: {
          added: [`create ${ARTICLE}`],
          removed: [`update ${ARTICLE}`],
          adjusted: [`read ${ARTICLE}`],
        },
      },
    ]);
    expect(await events()).toHaveLength(2);
  });

  it('records roles and API tokens, but not the use of a token', async () => {
    const role = (await request('boss', 'POST', '/admin/roles', { name: 'Temp', description: 'x' }))
      .body.data;
    await request('boss', 'PUT', `/admin/roles/${role.id}`, {
      name: 'Temporary',
      description: 'x',
    });
    await request('boss', 'DELETE', `/admin/roles/${role.id}`);
    const token = (
      await request('boss', 'POST', '/admin/api-tokens', {
        name: 'Short',
        description: '',
        type: 'full-access',
        lifespan: null,
      })
    ).body.data;
    expect((await request(token.accessKey, 'GET', '/api/articles')).status).toBe(200);
    await request('boss', 'POST', `/admin/api-tokens/${token.id}/regenerate`);
    await request('boss', 'DELETE', `/admin/api-tokens/${token.id}`);

    const log = await events();
    expect(log.map(({ action, label }) => [action, label])).toEqual([
      ['role.create', 'Temp'],
      ['role.update', 'Temporary'],
      ['role.delete', 'Temporary'],
      ['api-token.create', 'Short'],
      ['api-token.update', 'Short'],
      ['api-token.delete', 'Short'],
    ]);
    expect(log[4].details).toEqual({ changed: ['key'] });
    expect(JSON.stringify(log)).not.toContain(token.accessKey);
  });
});

describe('reading the log', () => {
  const seed = (rows: object[]) =>
    Promise.all(
      rows.map((row) =>
        app.strapi.db.query(EVENT).create({
          data: { action: 'entry.update', actorType: 'admin', actorId: 1, source: 'admin', ...row },
        })
      )
    );

  it('is for those with its own permission only', async () => {
    for (const route of ['', '/options', '/export']) {
      expect((await request(null, 'GET', `/rewind/activity${route}`)).status).toBe(401);
      expect((await request('writer', 'GET', `/rewind/activity${route}`)).status).toBe(403);
      expect((await request('auditor', 'GET', `/rewind/activity${route}`)).status).toBe(200);
    }
  });

  it('filters, pages, and offers what there is to filter by', async () => {
    await seed([
      { label: 'one', contentType: ARTICLE, actorName: 'Old Name' },
      { label: 'two', contentType: NOTE, actorType: 'server', actorId: null, source: 'server' },
      { label: 'three', contentType: ARTICLE, action: 'entry.delete', actorName: 'New Name' },
    ]);
    const labels = async (query: string) =>
      (await request('auditor', 'GET', `/rewind/activity?${query}`)).body.data
        .map((row: any) => row.label)
        .sort();

    expect(await labels('actor=admin:1')).toEqual(['one', 'three']);
    expect(await labels('actor=server:')).toEqual(['two']);
    expect(await labels(`contentType=${NOTE}`)).toEqual(['two']);
    expect(await labels('action=entry.delete')).toEqual(['three']);
    expect(await labels('from=2099-01-01')).toEqual([]);
    expect(await labels('to=2099-01-01&from=2000-01-01')).toHaveLength(3);
    expect(await labels('pageSize=2&page=2')).toHaveLength(1);
    for (const bad of ['from=yesterday', 'actor=admin:x', 'actor[$ne]=1']) {
      expect((await request('auditor', 'GET', `/rewind/activity?${bad}`)).status).toBe(400);
    }

    const { data } = (await request('auditor', 'GET', '/rewind/activity/options')).body;
    expect(data.actions).toEqual(['entry.delete', 'entry.update']);
    expect(data.contentTypes.map((type: any) => type.uid)).toEqual([ARTICLE, NOTE]);
    expect(data.actors).toHaveLength(2);
  });

  it('exports what the filters match, safe to open in a spreadsheet', async () => {
    await seed([
      { label: '=HYPERLINK("http://evil")', details: { changed: ['name'] } },
      { label: 'left out', action: 'entry.delete' },
    ]);
    const { data } = (
      await request('auditor', 'GET', '/rewind/activity/export?action=entry.update')
    ).body;
    const [header, line, ...rest] = data.body.trim().split('\r\n');

    expect(header).toContain('time,action,actor type');
    expect(line).toContain(`"'=HYPERLINK(""http://evil"")","{""changed"":[""name""]}"`);
    expect(rest).toEqual([]);
    expect(data).toMatchObject({ count: 1, truncated: false });
  });

  it('forgets what is older than 90 days', async () => {
    await seed([{ label: 'old' }, { label: 'recent' }]);
    const now = Date.now();
    const { tableName } = app.strapi.db.metadata.get(EVENT);
    const age = (label: string, days: number) =>
      app.strapi.db
        .connection(tableName)
        .where({ label })
        .update({ created_at: now - days * 86_400_000 });
    await age('old', 91);
    await age('recent', 89);

    expect(await app.strapi.plugin('rewind').service('activity').prune()).toBe(1);
    expect((await events()).map((event) => event.label)).toEqual(['recent']);
  });
});

it('says both that an entry was created and that it was published at once', async () => {
  await request('boss', 'POST', cm(ARTICLE, '/actions/publish'), { title: 'Straight out' });
  expect(await actions()).toEqual(['entry.create', 'entry.publish']);
});
