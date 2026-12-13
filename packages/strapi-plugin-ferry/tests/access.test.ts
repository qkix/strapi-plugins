import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

import { PLUGIN_PATH, bootWithFerry } from './helpers';

/**
 * What the admin endpoints give to people with different roles, asked over real
 * HTTP. Ferry's own permissions say who may use it, never which content.
 */

const ARTICLE = 'api::article.article';
const AUTHOR = 'api::author.author';
const MEMO = 'api::memo.memo';
const HOME = 'api::home.home';
const FIELDS = ['title', 'notes', 'seo.heading', 'seo.secret', 'author'];
const MINE = 'ferryaccess000000001';
const THEIRS = 'ferryaccess000000002';

let app: TestStrapiInstance;
let server: http.Server;
let base: string;
const sessions: Record<string, string> = {};
const users: Record<string, number> = {};

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

const request = async (who: string, method: string, route: string, body?: unknown) => {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: { authorization: `Bearer ${sessions[who]}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  await settle();
  return { status: response.status, body: (await response.json()) as any };
};

const exported = async (who: string, options: Record<string, unknown> = {}) => {
  const { status, body } = await request(who, 'POST', '/ferry/export', {
    uid: ARTICLE,
    envelope: true,
    ...options,
  });
  return {
    status,
    warnings: body.warnings as string[],
    text: body.body as string,
    documents: status === 200 && options.format !== 'csv' ? JSON.parse(body.body).documents : [],
  };
};

const imported = (
  who: string,
  documents: unknown[],
  options: Record<string, unknown> = {},
  route = '/ferry/import'
) =>
  request(who, 'POST', route, {
    uid: ARTICLE,
    content: JSON.stringify({ ferry: 1, contentType: options.uid ?? ARTICLE, documents }),
    ...options,
  });

const find = (documentId: string, more: Record<string, unknown> = {}) =>
  app.strapi.documents(ARTICLE as never).findOne({
    documentId,
    populate: ['seo', 'author', 'createdBy', 'updatedBy'],
    ...more,
  } as never) as Promise<any>;

beforeAll(async () => {
  const localized = { i18n: { localized: true } };
  const plain = (singularName: string, attributes: Record<string, unknown>, more = {}) => ({
    info: { singularName, pluralName: `${singularName}s`, displayName: singularName },
    attributes,
    ...more,
  });

  app = await bootWithFerry({
    contentTypes: {
      article: {
        info: { singularName: 'article', pluralName: 'articles', displayName: 'Article' },
        options: { draftAndPublish: true },
        pluginOptions: localized,
        attributes: {
          title: { type: 'string', pluginOptions: localized },
          notes: { type: 'text', pluginOptions: localized },
          seo: { type: 'component', component: 'shared.seo', pluginOptions: localized },
          author: { type: 'relation', relation: 'manyToOne', target: AUTHOR },
        },
      },
      author: plain('author', { name: { type: 'string' } }),
      // Nobody below is given this one.
      memo: plain('memo', { text: { type: 'string' } }),
      home: plain('home', { headline: { type: 'string' } }, { kind: 'singleType' }),
    },
    components: {
      'shared.seo': {
        info: { displayName: 'Seo' },
        attributes: { heading: { type: 'string' }, secret: { type: 'string' } },
      },
    },
    locales: [
      { code: 'en', name: 'English (en)' },
      { code: 'pl', name: 'Polish (pl)' },
    ],
    plugins: { ferry: { enabled: true, resolve: PLUGIN_PATH } },
  } as never);

  const { strapi } = app;
  strapi.server.mount();
  server = http.createServer(strapi.server.app.callback());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const ferry = ['export', 'import'].map((name) => ({
    action: `plugin::ferry.${name}`,
    subject: null,
    conditions: [],
    properties: {},
  }));
  const on = (
    action: string,
    { fields = FIELDS, locales = ['en', 'pl'], conditions = [] as string[] } = {}
  ) => ({
    action: `plugin::content-manager.explorer.${action}`,
    subject: ARTICLE,
    conditions,
    properties: action === 'publish' ? { locales } : { fields, locales },
  });
  const all = (more = {}) => ['create', 'read', 'update'].map((action) => on(action, more));
  const own = { conditions: ['admin::is-creator'] };
  const home = ['read', 'update'].map((action) => ({
    action: `plugin::content-manager.explorer.${action}`,
    subject: HOME,
    conditions: [],
    properties: { fields: ['headline'] },
  }));

  const roles: Record<string, unknown[]> = {
    ferryOnly: [...ferry],
    reader: [...ferry, on('read')],
    editor: [...ferry, ...all(), ...home],
    publisher: [...ferry, ...all(), on('publish')],
    updater: [...ferry, on('read'), on('update')],
    english: [...ferry, ...all({ locales: ['en'] })],
    noNotes: [...ferry, ...all({ fields: FIELDS.filter((field) => field !== 'notes') })],
    halfSeo: [...ferry, ...all({ fields: ['title', 'seo.heading'] })],
    own: [...ferry, ...all(own), on('publish', own)],
  };
  const password = 'Testing123';
  for (const [name, permissions] of Object.entries(roles)) {
    const role = await strapi.service('admin::role').create({ name, description: name });
    await strapi.service('admin::role').assignPermissions(role.id, permissions);
    const email = `${name.toLowerCase()}@example.com`;
    const user = await strapi.service('admin::user').create({
      email,
      firstname: name,
      isActive: true,
      password,
      roles: [role.id],
    });
    users[name] = user.id;
    const login = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    sessions[name] = ((await login.json()) as any).data.token;
  }
}, 180_000);

afterAll(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  await app?.destroy();
});

beforeEach(async () => {
  const { strapi } = app;
  for (const uid of [ARTICLE, AUTHOR, MEMO, HOME]) await strapi.db.query(uid).deleteMany({});
  await strapi.documents(MEMO).create({ data: { text: 'Secret memo' } });

  const documents = strapi.documents(ARTICLE);
  const create = (documentId: string, title: string, creator: number) =>
    documents.create({
      locale: 'en',
      data: {
        documentId,
        title,
        notes: `Private ${title}`,
        seo: { heading: 'H', secret: 'S' },
        createdBy: creator,
      },
    });
  await create(MINE, 'Mine', users.own);
  await create(THEIRS, 'Theirs', users.editor);
  await documents.update({ documentId: MINE, locale: 'pl', data: { title: 'Po polsku' } });
  await settle();
});

describe('the list of content types', () => {
  const list = async (who: string) =>
    (await request(who, 'GET', '/ferry/content-types')).body.contentTypes.map((type: any) => [
      type.uid,
      type.canExport,
      type.canImport,
    ]);

  it('holds only what a role may read or write', async () => {
    expect(await list('ferryOnly')).toEqual([]);
    expect(await list('reader')).toEqual([[ARTICLE, true, false]]);
    expect(await list('editor')).toEqual([
      [ARTICLE, true, true],
      [HOME, true, true],
    ]);
  });

  it('describes the fields of those, without the hidden ones', async () => {
    expect((await request('ferryOnly', 'GET', `/ferry/plan/${ARTICLE}`)).status).toBe(404);
    expect((await request('editor', 'GET', `/ferry/plan/${MEMO}`)).status).toBe(404);
    const plan = (await request('noNotes', 'GET', `/ferry/plan/${ARTICLE}`)).body;
    expect(plan.scalars.map((field: any) => field.name)).toEqual(['title']);
  });
});

describe('export', () => {
  it('gives an editor everything, and no warning', async () => {
    const { documents, warnings } = await exported('editor');
    expect(documents.map((document: any) => document.notes)).toEqual([
      'Private Mine',
      'Private Theirs',
    ]);
    expect(warnings).toEqual([]);
  });

  it('refuses a content type the role may not read', async () => {
    expect((await exported('ferryOnly')).status).toBe(403);
    expect((await exported('editor', { uid: MEMO })).status).toBe(403);
    expect((await exported('editor', { uid: 'admin::user' })).status).toBe(403);
  });

  it('leaves out a hidden field, and says so', async () => {
    const { text, warnings } = await exported('noNotes');
    expect(text).not.toContain('Private');
    expect(warnings.join()).toContain('may not read them: notes');

    const half = await exported('halfSeo');
    expect(half.documents[0].seo).toEqual({ heading: 'H' });

    const csv = await exported('noNotes', { format: 'csv' });
    expect(csv.text).toContain('title');
    expect(csv.text).not.toContain('notes');
  });

  it('refuses to filter or sort by a hidden field', async () => {
    const guess = { filters: { notes: { $startsWith: 'Private' } } };
    expect((await exported('noNotes', guess)).status).toBe(400);
    expect((await exported('noNotes', { sort: 'notes:asc' })).status).toBe(400);
    expect((await exported('editor', guess)).documents).toHaveLength(2);
  });

  it('follows a list filtered or sorted by author, as the Content Manager does', async () => {
    const byAuthor = { filters: { $and: [{ createdBy: { id: { $eq: users.own } } }] } };
    for (const who of ['editor', 'noNotes']) {
      const { status, documents } = await exported(who, { ...byAuthor, sort: 'createdBy.id:ASC' });
      expect(status).toBe(200);
      expect(documents.map((document: any) => document.documentId)).toEqual([MINE]);
    }

    // A hidden field does not get through beside it, however deep.
    const mixed = { $and: [...byAuthor.filters.$and, { $or: [{ notes: { $contains: 'P' } }] }] };
    expect((await exported('noNotes', { filters: mixed })).status).toBe(400);
  });

  it('gives away nothing about the people themselves', async () => {
    for (const field of ['email', 'password', 'resetPasswordToken']) {
      const filters = { createdBy: { [field]: { $startsWith: 'a' } } };
      expect((await exported('editor', { filters })).status).toBe(400);
      expect((await exported('editor', { sort: `createdBy.${field}:asc` })).status).toBe(400);
    }
  });

  it('keeps an unknown filter from quietly exporting everything', async () => {
    expect((await exported('editor', { filters: { nope: { $eq: 1 } } })).status).toBe(400);
  });

  it('keeps to the entries and the locales of the role', async () => {
    const ids = async (who: string, options = {}) =>
      (await exported(who, options)).documents.map((document: any) => document.documentId);

    expect(await ids('own')).toEqual([MINE]);
    expect(await ids('own', { documentIds: [MINE, THEIRS] })).toEqual([MINE]);
    expect(await ids('own', { filters: { documentId: THEIRS } })).toEqual([]);
    expect(await ids('english', { locale: 'pl' })).toEqual([]);
    expect(await ids('editor', { locale: 'pl' })).toEqual([MINE]);
  });
});

describe('import', () => {
  const change = [{ documentId: MINE, title: 'Changed' }];

  it.each(['ferryOnly', 'reader'])('refuses %s, who may not write', async (who) => {
    for (const route of ['/ferry/import', '/ferry/import/preview']) {
      expect((await imported(who, change, {}, route)).status).toBe(403);
    }
    expect((await find(MINE)).title).toBe('Mine');
  });

  it('refuses a content type the role may not write', async () => {
    const { status } = await imported('editor', [{ text: 'x' }], { uid: MEMO });
    expect(status).toBe(403);
    expect(await app.strapi.documents(MEMO).count({})).toBe(1);
  });

  it('writes for an editor, and records who it was', async () => {
    const { body } = await imported('editor', [...change, { title: 'New' }]);
    expect(body).toMatchObject({ applied: true, created: 1, updated: 1, errored: 0, warnings: [] });

    const changed = await find(MINE);
    expect(changed.title).toBe('Changed');
    expect(changed.createdBy.id).toBe(users.own);
    expect(changed.updatedBy.id).toBe(users.editor);
    const [fresh] = (await app.strapi
      .documents(ARTICLE)
      .findMany({ filters: { title: 'New' }, populate: ['createdBy'] })) as any[];
    expect(fresh.createdBy.id).toBe(users.editor);
  });

  it('tells creating from updating', async () => {
    const { body } = await imported('updater', [...change, { title: 'New' }]);
    expect(body).toMatchObject({ applied: false, updated: 1, errored: 1 });
    expect(body.rows[1].message).toContain('may not create');
    expect((await find(MINE)).title).toBe('Mine');
  });

  it('says in the dry run what the import would refuse', async () => {
    const theirs = [...change, { documentId: THEIRS, title: 'Changed' }];
    const { body } = await imported('own', theirs, {}, '/ferry/import/preview');
    expect(body).toMatchObject({ applied: false, updated: 1, errored: 1 });
    expect(body.rows[1]).toMatchObject({ documentId: THEIRS, outcome: 'error' });

    await imported('own', theirs);
    expect((await find(MINE)).title).toBe('Mine');
    expect((await find(THEIRS)).title).toBe('Theirs');
  });

  it('commits the rows that may be written when asked to carry on', async () => {
    const rows = [...change, { documentId: THEIRS, title: 'Changed' }];
    const { body } = await imported('own', rows, { continueOnError: true });
    expect(body).toMatchObject({ applied: true, updated: 1, errored: 1 });
    expect((await find(MINE)).title).toBe('Changed');
    expect((await find(THEIRS)).title).toBe('Theirs');
  });

  it('lets somebody limited to their own entries create one', async () => {
    const { body } = await imported('own', [{ title: 'New' }]);
    expect(body).toMatchObject({ applied: true, created: 1, errored: 0 });
  });

  it('leaves a field alone that the role may not edit', async () => {
    const row = { ...change[0], notes: 'Overwritten' };
    const { body } = await imported('noNotes', [row]);
    expect(body.applied).toBe(true);
    expect(body.warnings.join()).toContain('may not change them: notes');
    expect(await find(MINE)).toMatchObject({ title: 'Changed', notes: 'Private Mine' });
  });

  it('does not wipe the hidden half of a component', async () => {
    const { body } = await imported('halfSeo', [{ ...change[0], seo: { heading: 'New' } }]);
    expect(body.warnings.join()).toContain('seo');
    expect((await find(MINE)).seo).toMatchObject({ heading: 'H', secret: 'S' });
  });

  it('does not take the author of a document from the file', async () => {
    await imported('editor', [{ ...change[0], createdBy: users.editor }]);
    expect((await find(MINE)).createdBy.id).toBe(users.own);
  });

  it('keeps to the locales of the role', async () => {
    const { body } = await imported('english', change, { locale: 'pl' });
    expect(body).toMatchObject({ applied: false, errored: 1 });
    expect((await imported('english', [{ title: 'Nowy' }], { locale: 'pl' })).body.errored).toBe(1);
    expect((await find(MINE, { locale: 'pl' })).title).toBe('Po polsku');
    expect((await imported('english', change)).body.applied).toBe(true);
  });

  it('publishes only for somebody who may publish', async () => {
    const published = { status: 'published' };
    const { body } = await imported('editor', change, published);
    expect(body).toMatchObject({ applied: false, errored: 1 });
    expect(body.rows[0].message).toContain('may not publish');
    expect(await find(MINE, published)).toBeFalsy();

    expect((await imported('publisher', change, published)).body.applied).toBe(true);
    expect((await find(MINE, published)).title).toBe('Changed');
  });

  it('checks a single type as well', async () => {
    const row = [{ headline: 'Hello' }];
    // Nobody has saved it yet, and this role may only update it.
    expect((await imported('editor', row, { uid: HOME })).body.errored).toBe(1);

    await app.strapi.documents(HOME).create({ data: { headline: 'Old' } });
    expect((await imported('editor', row, { uid: HOME })).body.applied).toBe(true);
    expect((await imported('publisher', row, { uid: HOME })).status).toBe(403);
  });
});
