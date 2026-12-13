import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

/**
 * Who may read and restore a version through the panel's endpoints, asked over
 * real HTTP by admin users with different roles.
 */

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const UID = 'api::article.article';
const PERSON = 'api::person.person';
const VERSION_UID = 'plugin::rewind.version';
const FIELDS = ['title', 'notes', 'author'];

let app: TestStrapiInstance;
let server: http.Server;
let base: string;
const sessions: Record<string, string> = {};

let documentId: string;
let first: number;
let second: number;
let polish: number;

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

const request = async (who: string, method: string, route: string, body?: unknown) => {
  const response = await fetch(`${base}/rewind/versions${route}`, {
    method,
    headers: { authorization: `Bearer ${sessions[who]}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  await settle();
  return { status: response.status, body: await response.json() };
};

const list = async (who: string) =>
  (await request(who, 'GET', `?contentType=${UID}&documentId=${documentId}`)).body;

const title = async (locale = 'en') =>
  (await app.strapi.documents(UID).findOne({ documentId, locale })).title;

beforeAll(async () => {
  const localized = { i18n: { localized: true } };
  app = await createTestStrapi({
    contentTypes: {
      article: {
        info: { singularName: 'article', pluralName: 'articles', displayName: 'Article' },
        options: { draftAndPublish: true },
        pluginOptions: localized,
        attributes: {
          title: { type: 'string', pluginOptions: localized },
          notes: { type: 'string', pluginOptions: localized },
          author: { type: 'relation', relation: 'oneToOne', target: PERSON },
        },
      },
      person: {
        info: { singularName: 'person', pluralName: 'people', displayName: 'Person' },
        attributes: { name: { type: 'string' } },
      },
    },
    locales: [
      { code: 'en', name: 'English (en)' },
      { code: 'pl', name: 'Polish (pl)' },
    ],
    plugins: {
      rewind: {
        enabled: true,
        resolve: PLUGIN_ROOT,
        config: { contentTypes: [UID], trackApiWrites: true },
      },
    },
  } as never);

  const { strapi } = app;
  strapi.server.mount();
  server = http.createServer(strapi.server.app.callback());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const on = (action: string, fields = FIELDS, locales = ['en', 'pl'], conditions = [] as any) => ({
    action: `plugin::content-manager.explorer.${action}`,
    subject: UID,
    conditions,
    properties: { fields, locales },
  });
  const people = {
    action: 'plugin::content-manager.explorer.read',
    subject: PERSON,
    conditions: [],
    properties: { fields: ['name'] },
  };
  const roles: Record<string, unknown[]> = {
    nobody: [],
    reader: [on('read'), people],
    editor: [on('read'), on('update'), people],
    english: [on('read', FIELDS, ['en']), on('update', FIELDS, ['en'])],
    noNotes: [on('read', ['title', 'author']), on('update', ['title', 'author'])],
    ownOnly: [on('read', FIELDS, ['en', 'pl'], ['admin::is-creator'])],
  };
  const password = 'Testing123';
  for (const [name, permissions] of Object.entries(roles)) {
    const role = await strapi.service('admin::role').create({ name, description: name });
    await strapi.service('admin::role').assignPermissions(role.id, permissions);
    const email = `${name.toLowerCase()}@example.com`;
    await strapi.service('admin::user').create({
      email,
      firstname: name,
      isActive: true,
      password,
      roles: [role.id],
    });
    const login = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    sessions[name] = (await login.json()).data.token;
  }
}, 120_000);

afterAll(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  await app?.destroy();
});

beforeEach(async () => {
  const { strapi } = app;
  await strapi.db.query(UID).deleteMany({});
  await strapi.db.query(PERSON).deleteMany({});
  await settle();
  await strapi.db.query(VERSION_UID).deleteMany({});

  const author = await strapi.documents(PERSON).create({ data: { name: 'Ada' } });
  const documents = strapi.documents(UID);
  ({ documentId } = await documents.create({ data: { title: 'First', notes: 'Private one' } }));
  await settle();
  await documents.update({
    documentId,
    data: { title: 'Second', notes: 'Private two', author: author.documentId },
  });
  await settle();
  await documents.update({ documentId, locale: 'pl', data: { title: 'Po polsku' } });
  await settle();

  const rows = await strapi.db.query(VERSION_UID).findMany({ orderBy: { id: 'asc' } });
  [first, second, polish] = rows.map((row: { id: number }) => row.id);
});

describe('reading', () => {
  it('gives a reader the whole history', async () => {
    expect((await list('reader')).meta.total).toBe(3);
    const one = await request('reader', 'GET', `/${second}`);
    expect(one.body.data.data).toMatchObject({ title: 'Second', notes: 'Private two' });
    expect(one.body.data.relations.author[0].label).toBe('Ada');
    expect((await request('reader', 'GET', `/${second}/diff`)).body.data.changes).toHaveLength(3);
  });

  it.each(['nobody', 'ownOnly'])(
    'gives %s nothing of a document they may not open',
    async (who) => {
      expect(await list(who)).toMatchObject({ data: [], meta: { total: 0 } });
      for (const route of [`/${first}`, `/${first}/diff`, `/${first}/preview`]) {
        const answer = await request(who, 'GET', route);
        expect(answer.status).toBe(404);
        expect(JSON.stringify(answer.body)).not.toContain('First');
      }
    }
  );

  it('keeps to the locales of the role', async () => {
    expect((await list('english')).data.map((row: any) => row.locale)).toEqual(['en', 'en']);
    expect((await request('english', 'GET', `/${polish}`)).status).toBe(404);
  });

  it('leaves out fields, and the names of entries, the role may not read', async () => {
    const one = await request('noNotes', 'GET', `/${second}`);
    const diff = await request('noNotes', 'GET', `/${second}/diff`);

    expect(one.body.data.data.title).toBe('Second');
    expect(diff.body.data.changes.map((change: any) => change.field)).toEqual(['title', 'author']);
    for (const { body } of [one, diff]) {
      expect(JSON.stringify(body)).not.toContain('Private');
      expect(JSON.stringify(body)).not.toContain('Ada');
    }
  });
});

describe('restoring and pinning', () => {
  it('lets an editor do both', async () => {
    expect((await request('editor', 'GET', `/${first}/preview`)).status).toBe(200);
    expect((await request('editor', 'POST', `/${first}/restore`)).status).toBe(200);
    expect(await title()).toBe('First');

    const pin = await request('editor', 'PUT', `/${second}/pin`, { pinned: true });
    expect(pin.status).toBe(200);
  });

  it.each([
    ['nobody', 404],
    ['ownOnly', 404],
    ['reader', 403],
  ])('refuses %s', async (who, status) => {
    expect((await request(who, 'POST', `/${first}/restore`)).status).toBe(status);
    expect((await request(who, 'PUT', `/${first}/pin`, { pinned: true })).status).toBe(status);

    expect(await title()).toBe('Second');
    const row = await app.strapi.db.query(VERSION_UID).findOne({ where: { id: first } });
    expect(row.pinned).toBeFalsy();
  });

  it('says which field stands in the way', async () => {
    for (const [method, route] of [
      ['GET', 'preview'],
      ['POST', 'restore'],
    ]) {
      const answer = await request('noNotes', method, `/${first}/${route}`);
      expect(answer.status).toBe(403);
      expect(answer.body.error.message).toContain('may not edit: notes');
    }
    expect(await title()).toBe('Second');
  });
});
