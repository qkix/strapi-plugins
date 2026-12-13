import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

/**
 * Rewind's own MCP tools, over real HTTP and with tokens of real admin users,
 * because what matters most here is what a limited token is refused.
 */

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const UID = 'api::article.article';
const PERSON = 'api::person.person';
const VERSION_UID = 'plugin::rewind.version';
const FIELDS = ['title', 'notes', 'slug', 'seo.heading', 'seo.secret', 'author'];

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
const call = async (who: string, name: string, args: Record<string, unknown>) => {
  const message = await rpc(tokens[who], 'tools/call', { name, arguments: args });
  if (message.error) return { refused: message.error.message as string };
  if (message.result.isError) return { refused: message.result.content[0].text as string };
  return message.result.structuredContent;
};

const toolNames = async (who: string): Promise<string[]> =>
  (await rpc(tokens[who], 'tools/list')).result.tools
    .map((tool: { name: string }) => tool.name)
    .filter((name: string) => name.startsWith('rewind_'));

const rows = () => app.strapi.db.query(VERSION_UID).findMany({ orderBy: { id: 'asc' } });

const draft = (documentId: string, locale = 'en') =>
  app.strapi.documents(UID).findOne({ documentId, locale, populate: ['seo', 'author'] });

/** Two versions of one document: 'First', then 'Second'. */
const twoVersions = async () => {
  const documents = app.strapi.documents(UID);
  const author = await app.strapi.documents(PERSON).create({ data: { name: 'Ada' } });
  const { documentId } = await documents.create({
    data: { title: 'First', notes: 'Private one', slug: 'one', seo: { heading: 'H1' } },
  });
  await settle();
  await documents.update({
    documentId,
    data: {
      title: 'Second',
      notes: 'Private two',
      seo: { heading: 'H2' },
      author: author.documentId,
    },
  });
  await settle();
  const [first, second] = (await rows()).map((row: { id: number }) => row.id);
  return { documentId, first, second };
};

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
          slug: { type: 'string' },
          seo: { type: 'component', component: 'shared.seo', pluginOptions: localized },
          author: { type: 'relation', relation: 'oneToOne', target: PERSON },
        },
      },
      person: {
        info: { singularName: 'person', pluralName: 'people', displayName: 'Person' },
        attributes: { name: { type: 'string' } },
      },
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
    plugins: {
      rewind: {
        enabled: true,
        resolve: PLUGIN_ROOT,
        config: { contentTypes: [UID], trackApiWrites: true },
      },
    },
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

  const on = (
    action: string,
    { subject = UID, fields = FIELDS, locales = ['en', 'pl'] }: Record<string, any> = {}
  ) => ({
    action: `plugin::content-manager.explorer.${action}`,
    subject,
    conditions: [],
    properties: { fields, locales },
  });
  const person = { subject: PERSON, fields: ['name'], locales: undefined };
  const withoutNotes = FIELDS.filter((field) => field !== 'notes');

  const grants: Record<string, unknown[]> = {
    editor: [on('read'), on('update'), on('read', person)],
    reader: [on('read'), on('read', person)],
    outsider: [on('read', person), on('update', person)],
    english: [on('read', { locales: ['en'] }), on('update', { locales: ['en'] })],
    noNotes: [on('read', { fields: withoutNotes }), on('update', { fields: withoutNotes })],
    halfSeo: [on('read', { fields: ['title', 'seo.heading'] })],
    readsAllEditsTitle: [on('read'), on('update', { fields: ['title'] })],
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
  await app.strapi.db.query(UID).deleteMany({});
  await app.strapi.db.query(PERSON).deleteMany({});
  await settle();
  await app.strapi.db.query(VERSION_UID).deleteMany({});
});

describe('which tools a token is offered', () => {
  it('depends on what it may do to a versioned content type', async () => {
    expect((await toolNames('editor')).sort()).toEqual([
      'rewind_compare_versions',
      'rewind_list_versions',
      'rewind_restore_version',
    ]);
    expect((await toolNames('reader')).sort()).toEqual([
      'rewind_compare_versions',
      'rewind_list_versions',
    ]);
    expect(await toolNames('outsider')).toEqual([]);
  });
});

describe('rewind_list_versions', () => {
  it('lists newest first, a page at a time, without content', async () => {
    const { documentId, first, second } = await twoVersions();
    const args = { contentType: UID, documentId };

    const all = await call('reader', 'rewind_list_versions', args);
    expect(all.total).toBe(2);
    expect(all.versions.map((v: any) => [v.id, v.origin, v.label])).toEqual([
      [second, 'update', 'Second'],
      [first, 'create', 'First'],
    ]);
    expect(JSON.stringify(all)).not.toContain('Private');

    const page = await call('reader', 'rewind_list_versions', { ...args, page: 2, pageSize: 1 });
    expect(page.versions.map((v: any) => v.id)).toEqual([first]);
  });

  it('leaves out locales the token may not read', async () => {
    const { documentId } = await twoVersions();
    await app.strapi
      .documents(UID)
      .update({ documentId, locale: 'pl', data: { title: 'Po polsku' } });
    await settle();
    const args = { contentType: UID, documentId };

    expect((await call('reader', 'rewind_list_versions', args)).total).toBe(3);
    expect((await call('english', 'rewind_list_versions', args)).total).toBe(2);
    expect(await call('english', 'rewind_list_versions', { ...args, locale: 'pl' })).toEqual({
      versions: [],
      total: 0,
    });
  });
});

describe('rewind_compare_versions', () => {
  it('shows what an edit changed', async () => {
    const { first, second } = await twoVersions();
    const result = await call('reader', 'rewind_compare_versions', { version: second });

    expect([result.from, result.to, result.identical]).toEqual([first, second, false]);
    expect(result.hiddenChanges).toBe(0);
    const byField = Object.fromEntries(result.changes.map((c: any) => [c.field, c]));
    expect(Object.keys(byField).sort()).toEqual(['author', 'notes', 'seo', 'title']);
    expect(byField.title).toMatchObject({ before: 'First', after: 'Second' });
    expect(byField.author.linked[0].label).toBe('Ada');
  });

  it('hides fields the token may not read, and says that it did', async () => {
    const { second } = await twoVersions();

    const noNotes = await call('noNotes', 'rewind_compare_versions', { version: second });
    expect(noNotes.hiddenChanges).toBe(1);
    expect(JSON.stringify(noNotes)).not.toContain('Private');
    // Nor may it open a person, so the author is an id without a name.
    expect(JSON.stringify(noNotes)).not.toContain('Ada');

    // Half a component is not the component.
    const halfSeo = await call('halfSeo', 'rewind_compare_versions', { version: second });
    expect(halfSeo.changes.map((c: any) => c.field)).toEqual(['title']);
  });

  it('does not say whether a version it may not read exists', async () => {
    const { documentId } = await twoVersions();
    await app.strapi
      .documents(UID)
      .update({ documentId, locale: 'pl', data: { title: 'Po polsku' } });
    await settle();
    const polish = (await rows()).at(-1).id;

    const hidden = await call('english', 'rewind_compare_versions', { version: polish });
    const missing = await call('english', 'rewind_compare_versions', { version: 999999 });
    expect(hidden.refused).toContain(`no version ${polish} you can read`);
    expect(missing.refused).toContain('no version 999999 you can read');
  });
});

describe('rewind_restore_version', () => {
  it('changes nothing on a dry run, and says what it would do', async () => {
    const { documentId, first } = await twoVersions();
    const result = await call('editor', 'rewind_restore_version', { version: first, dryRun: true });

    expect(result).toMatchObject({ restored: false, documentId, goesLive: false });
    expect(result.fields).toContain('title');
    expect(result.changesEveryLocale).toContain('slug');
    expect((await draft(documentId)).title).toBe('Second');
    expect(await rows()).toHaveLength(2);
  });

  it('puts the version back as a draft, after saving the current state', async () => {
    const { documentId, first } = await twoVersions();
    await app.strapi.documents(UID).publish({ documentId });
    await settle();

    const result = await call('editor', 'rewind_restore_version', { version: first });
    expect(result.restored).toBe(true);
    expect(await draft(documentId)).toMatchObject({ title: 'First', seo: { heading: 'H1' } });

    const live = await app.strapi.documents(UID).findOne({ documentId, status: 'published' });
    expect(live.title).toBe('Second');
    expect((await rows()).at(-1)).toMatchObject({ origin: 'restore', label: 'Second' });
  });

  it.each([
    ['reader', 'rewind_restore_version'],
    ['outsider', 'rewind_restore_version'],
    ['noNotes', 'may not edit: notes'],
    ['readsAllEditsTitle', 'may not edit'],
  ])('refuses %s, and leaves the document alone', async (who, reason) => {
    const { documentId, first } = await twoVersions();

    const result = await call(who, 'rewind_restore_version', { version: first });
    expect(result.refused).toContain(reason);
    expect((await draft(documentId)).title).toBe('Second');
    expect(await rows()).toHaveLength(2);
  });

  it('refuses a locale the token may not edit', async () => {
    const { documentId } = await twoVersions();
    const documents = app.strapi.documents(UID);
    await documents.update({ documentId, locale: 'pl', data: { title: 'Raz' } });
    await settle();
    await documents.update({ documentId, locale: 'pl', data: { title: 'Dwa' } });
    await settle();
    const version = (await rows()).at(-2).id;

    const result = await call('english', 'rewind_restore_version', { version });
    expect(result.refused).toContain('you can read');
    expect((await draft(documentId, 'pl')).title).toBe('Dwa');
  });

  it('does not claim to restore a document that is gone', async () => {
    const { documentId, first } = await twoVersions();
    await app.strapi.documents(UID).delete({ documentId });
    await settle();

    const result = await call('editor', 'rewind_restore_version', { version: first });
    expect(result.refused).toContain('has been deleted');
  });
});
