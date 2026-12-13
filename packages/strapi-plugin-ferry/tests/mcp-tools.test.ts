import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

import { PLUGIN_PATH, bootWithFerry, fakeUpload } from './helpers';

/**
 * Ferry's MCP tool, over real HTTP and with tokens of real admin users, because
 * what matters most here is what a limited token does not get.
 */

const TOOL = 'ferry_export';
const ARTICLE = 'api::article.article';
const AUTHOR = 'api::author.author';
const MEMO = 'api::memo.memo';
const INVOICE = 'api::invoice.invoice';
const BOM = String.fromCharCode(0xfeff);
const FIELDS = ['title', 'notes', 'slug', 'seo.heading', 'seo.secret', 'author', 'cover'];

let app: TestStrapiInstance;
let server: http.Server;
let url: string;
let ownerId: number;
let strangerId: number;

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
const call = async (who: string, args: Record<string, unknown> = {}) => {
  const message = await rpc(tokens[who], 'tools/call', {
    name: TOOL,
    arguments: { contentType: ARTICLE, ...args },
  });
  if (message.error) return { refused: message.error.message as string };
  if (message.result.isError) return { refused: message.result.content[0].text as string };
  return message.result.structuredContent;
};

const tools = async (who: string): Promise<any[]> =>
  (await rpc(tokens[who], 'tools/list')).result.tools.filter((tool: { name: string }) =>
    tool.name.startsWith('ferry_')
  );

const titles = (result: any): string[] =>
  result.archive.documents.map((document: any) => document.title);

const article = (data: Record<string, unknown>, locale = 'en') =>
  app.strapi.documents(ARTICLE as never).create({ data, locale } as never) as Promise<any>;

/** Three articles: two of the token owner's, one of somebody else's. */
const threeArticles = async () => {
  const author = (await app.strapi
    .documents(AUTHOR as never)
    .create({ data: { name: 'Ada' } } as never)) as any;
  const file = await fakeUpload(app.strapi, 'coverhash');

  const one = await article({
    documentId: 'mcpferry000000000001',
    title: 'One',
    notes: 'Private one',
    slug: 'one',
    pin: 'hunter2',
    seo: { heading: 'H1', secret: 'S1' },
    author: author.documentId,
    cover: file.id,
    createdBy: ownerId,
  });
  await article({
    documentId: 'mcpferry000000000002',
    title: 'Two',
    notes: 'Private two',
    slug: 'two',
    createdBy: ownerId,
  });
  await article({
    documentId: 'mcpferry000000000003',
    title: 'Three',
    notes: 'Private three',
    slug: 'three',
    createdBy: strangerId,
  });
  return { one, author };
};

beforeAll(async () => {
  const localized = { i18n: { localized: true } };
  const plain = (singularName: string, attributes: Record<string, unknown>) => ({
    info: { singularName, pluralName: `${singularName}s`, displayName: singularName },
    attributes,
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
          slug: { type: 'string' },
          pin: { type: 'password' },
          seo: { type: 'component', component: 'shared.seo', pluginOptions: localized },
          author: { type: 'relation', relation: 'manyToOne', target: AUTHOR },
          cover: { type: 'media', multiple: false },
        },
      },
      author: plain('author', { name: { type: 'string' } }),
      // Nobody below is given this one.
      memo: plain('memo', { text: { type: 'string' } }),
      // And the project has said this one never leaves.
      invoice: plain('invoice', { amount: { type: 'integer' } }),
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
      ferry: { enabled: true, resolve: PLUGIN_PATH, config: { exclude: [INVOICE] } },
    },
    serverConfig: { mcp: { enabled: true } },
  } as never);

  const { strapi } = app;
  const superAdmin = await strapi.service('admin::role').getSuperAdmin();
  const user = (email: string) =>
    strapi
      .service('admin::user')
      .create({ email, firstname: 'Mcp', isActive: true, roles: [superAdmin.id] });
  ownerId = (await user('mcp@example.com')).id;
  strangerId = (await user('stranger@example.com')).id;
  const owner = await strapi.db
    .query('admin::user')
    .findOne({ where: { id: ownerId }, populate: ['roles'] });

  const ferry = { action: 'plugin::ferry.export', subject: null, conditions: [], properties: {} };
  const read = ({
    subject = ARTICLE,
    fields = FIELDS,
    locales = ['en', 'pl'] as string[] | undefined,
    conditions = [] as string[],
  } = {}) => ({
    action: 'plugin::content-manager.explorer.read',
    subject,
    conditions,
    properties: { fields, ...(locales ? { locales } : {}) },
  });
  const plainRead = (subject: string, fields: string[]) =>
    read({ subject, fields, locales: undefined });
  const withoutNotes = FIELDS.filter((field) => field !== 'notes');

  const grants: Record<string, unknown[]> = {
    full: [ferry, read(), plainRead(AUTHOR, ['name']), plainRead(INVOICE, ['amount'])],
    english: [ferry, read({ locales: ['en'] })],
    noNotes: [ferry, read({ fields: withoutNotes })],
    halfSeo: [ferry, read({ fields: ['title', 'seo.heading'] })],
    own: [ferry, read({ conditions: ['admin::is-creator'] })],
    // Reads the one type the project keeps out of Ferry.
    invoiceReader: [ferry, plainRead(INVOICE, ['amount'])],
    // Ferry's permission, and no content at all.
    ferryOnly: [ferry],
    // Reads articles in the Content Manager, but was not given Ferry.
    noFerry: [read()],
    // May import, which is not a reason to be handed an export.
    importer: [{ ...ferry, action: 'plugin::ferry.import' }, read()],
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
}, 180_000);

afterAll(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  await app?.destroy();
});

beforeEach(async () => {
  for (const uid of [ARTICLE, AUTHOR, MEMO, INVOICE, 'plugin::upload.file']) {
    await app.strapi.db.query(uid).deleteMany({});
  }
});

describe('who gets the tool', () => {
  it('needs Ferry’s export permission', async () => {
    expect((await tools('full')).map((tool) => tool.name)).toEqual([TOOL]);
    expect(await tools('noFerry')).toEqual([]);
    expect(await tools('importer')).toEqual([]);
  });

  it('offers only the content types the token may read', async () => {
    const [tool] = await tools('full');
    // Not the memo, which it may not read, nor the invoice, which is excluded.
    expect(tool.inputSchema.properties.contentType.enum.sort()).toEqual([ARTICLE, AUTHOR]);

    const [bare] = await tools('ferryOnly');
    expect(bare.inputSchema.properties.contentType.enum).toBeUndefined();
  });

  it('has no tool that writes', async () => {
    const names = (await rpc(tokens.full, 'tools/list')).result.tools.map((tool: any) => tool.name);
    expect(names.filter((name: string) => name.startsWith('ferry_'))).toEqual([TOOL]);
  });

  it.each(['noFerry', 'importer'])('refuses %s', async (who) => {
    await threeArticles();
    const result = await call(who);
    expect(result.refused).toContain(TOOL);
    expect(JSON.stringify(result)).not.toContain('Private');
  });
});

describe('what it exports', () => {
  it('returns a Ferry file, with relations as keys and media as a reference', async () => {
    const { one, author } = await threeArticles();
    const result = await call('full');

    expect(result).toMatchObject({
      contentType: ARTICLE,
      format: 'json',
      locale: 'en',
      count: 3,
      total: 3,
      nextStart: null,
      hiddenFields: [],
    });
    expect(result.archive).toMatchObject({
      ferry: 1,
      contentType: ARTICLE,
      status: 'draft',
      locale: 'en',
      count: 3,
    });
    expect(result.archive.documents[0]).toEqual({
      documentId: one.documentId,
      title: 'One',
      notes: 'Private one',
      slug: 'one',
      seo: { heading: 'H1', secret: 'S1' },
      author: author.documentId,
      cover: expect.objectContaining({ hash: 'coverhash' }),
      locale: 'en',
    });
    expect(result.warnings.join(' ')).toContain('travel as a reference');

    // Neither who made it, nor a password, in any form.
    const text = JSON.stringify(result);
    for (const absent of ['createdBy', 'updatedBy', 'hunter2', 'pin', 'example.com']) {
      expect(text).not.toContain(absent);
    }
  });

  it('is the file Ferry itself would write', async () => {
    await threeArticles();
    const { archive } = await call('full');
    const file = await app.strapi
      .plugin('ferry')
      .service('exporter')
      .run({ uid: ARTICLE, format: 'json', locale: 'en' });
    expect(archive).toEqual(JSON.parse(file.body));
  });

  it('hands over a page at a time', async () => {
    await threeArticles();

    const first = await call('full', { limit: 2 });
    expect([titles(first), first.total, first.nextStart]).toEqual([['One', 'Two'], 3, 2]);
    const second = await call('full', { limit: 2, start: first.nextStart });
    expect([titles(second), second.total, second.nextStart]).toEqual([['Three'], 3, null]);

    expect((await call('full', { limit: 101 })).refused).toBeTruthy();
  });

  it('returns fewer documents than asked when they are large', async () => {
    const notes = 'x'.repeat(150_000);
    for (const n of [1, 2, 3, 4, 5]) {
      await article({ documentId: `mcpferrybig000000000${n}`, title: `Big ${n}`, notes });
    }

    const seen: string[] = [];
    let start: number | null = 0;
    let calls = 0;
    while (start !== null && calls < 6) {
      const result: any = await call('full', { start, limit: 5 });
      expect(JSON.stringify(result.archive.documents).length).toBeLessThan(400_000);
      expect(result.total).toBe(5);
      seen.push(...titles(result));
      start = result.nextStart;
      calls += 1;
    }
    expect(calls).toBeGreaterThan(1);
    expect(seen).toEqual(['Big 1', 'Big 2', 'Big 3', 'Big 4', 'Big 5']);
  });

  it('filters, sorts and picks documents', async () => {
    await threeArticles();

    expect(titles(await call('full', { filters: { title: { $startsWith: 'T' } } }))).toEqual([
      'Two',
      'Three',
    ]);
    expect(titles(await call('full', { sort: 'title:asc' }))).toEqual(['One', 'Three', 'Two']);
    const picked = await call('full', { documentIds: ['mcpferry000000000002'] });
    expect([titles(picked), picked.total]).toEqual([['Two'], 1]);
  });

  it('reads the draft or the published version', async () => {
    const { one } = await threeArticles();
    await app.strapi.documents(ARTICLE as never).publish({ documentId: one.documentId } as never);
    await app.strapi
      .documents(ARTICLE as never)
      .update({ documentId: one.documentId, data: { title: 'One, edited' } } as never);

    const published = await call('full', { status: 'published' });
    expect([titles(published), published.total]).toEqual([['One'], 1]);
    expect(titles(await call('full'))).toContain('One, edited');
  });

  it('writes CSV with the flat fields', async () => {
    await threeArticles();
    const result = await call('full', { format: 'csv', limit: 1 });

    expect(result.archive).toBeUndefined();
    const [header, row] = result.csv.slice(BOM.length).split('\r\n');
    expect(header).toBe('documentId,locale,title,notes,slug,author');
    expect(row).toContain('Private one');
    expect(result.nextStart).toBe(1);
    expect(result.warnings.join(' ')).toContain('CSV carries flat fields only');
  });

  it('changes nothing', async () => {
    await threeArticles();
    const before = await app.strapi.db.query(ARTICLE).findMany({ orderBy: { id: 'asc' } });
    await call('full');
    await call('full', { format: 'csv' });
    expect(await app.strapi.db.query(ARTICLE).findMany({ orderBy: { id: 'asc' } })).toEqual(before);
  });
});

describe('what a limited token does not get', () => {
  it.each([
    ['a content type it may not read', 'full', MEMO],
    ['a content type the project excluded, even with read access', 'full', INVOICE],
    ['a content type of a plugin', 'full', 'plugin::upload.file'],
    ['the admin users', 'full', 'admin::user'],
    ['a content type that does not exist', 'full', 'api::nope.nope'],
    ['anything, with Ferry’s permission alone', 'ferryOnly', ARTICLE],
    ['authors, with access to articles only', 'english', AUTHOR],
    ['an excluded type, to a token that reads nothing else', 'invoiceReader', INVOICE],
  ])('refuses %s', async (_what, who, contentType) => {
    await threeArticles();
    await app.strapi.documents(MEMO as never).create({ data: { text: 'Private memo' } } as never);
    await app.strapi.documents(INVOICE as never).create({ data: { amount: 4242 } } as never);

    const result = await call(who, { contentType });
    expect(result.refused).toBeTruthy();
    const text = JSON.stringify(result);
    for (const absent of ['Private', '4242', 'Ada', 'coverhash', 'example.com']) {
      expect(text).not.toContain(absent);
    }
  });

  it('leaves out a field it may not read, and says so', async () => {
    await threeArticles();

    const json = await call('noNotes');
    expect(json.hiddenFields).toEqual(['notes']);
    expect(json.count).toBe(3);
    expect(json.archive.documents[0]).not.toHaveProperty('notes');
    expect(JSON.stringify(json)).not.toContain('Private');

    const csv = await call('noNotes', { format: 'csv' });
    expect(csv.csv.slice(BOM.length).split('\r\n')[0]).toBe('documentId,locale,title,slug,author');
    expect(JSON.stringify(csv)).not.toContain('Private');
  });

  it('cannot find out about a hidden field by filtering or sorting on it', async () => {
    await threeArticles();

    for (const args of [
      { filters: { notes: { $contains: 'Private one' } } },
      { filters: { $or: [{ notes: { $contains: 'one' } }] } },
      { filters: { createdBy: { email: { $startsWith: 'mcp' } } } },
      { filters: { pin: { $startsWith: '$' } } },
      { sort: 'notes:asc' },
    ]) {
      const result = await call('noNotes', args);
      expect(result.refused, JSON.stringify(args)).toBeTruthy();
      expect(JSON.stringify(result)).not.toContain('Private');
    }
  });

  it('gives the part of a component it may read, and no more', async () => {
    await threeArticles();
    const result = await call('halfSeo');

    expect(result.archive.documents[0]).toEqual({
      documentId: 'mcpferry000000000001',
      title: 'One',
      seo: { heading: 'H1' },
      locale: 'en',
    });
    expect(result.hiddenFields.sort()).toEqual(['author', 'cover', 'notes', 'slug']);
    const text = JSON.stringify(result);
    for (const absent of ['S1', 'Private', 'coverhash']) expect(text).not.toContain(absent);
  });

  it('leaves out a locale it may not read', async () => {
    const { one } = await threeArticles();
    await app.strapi.documents(ARTICLE as never).update({
      documentId: one.documentId,
      locale: 'pl',
      data: { title: 'Jeden', notes: 'Prywatne' },
    } as never);

    const polish = await call('full', { locale: 'pl' });
    expect([titles(polish), polish.total, polish.locale]).toEqual([['Jeden'], 1, 'pl']);

    const refused = await call('english', { locale: 'pl' });
    expect([refused.count, refused.total, refused.archive.documents]).toEqual([0, 0, []]);
    expect(JSON.stringify(refused)).not.toContain('Jeden');
    expect((await call('english')).count).toBe(3);

    // Nor by asking for the Polish rows through a filter.
    const sneaky = await call('english', { filters: { locale: 'pl' } });
    expect(JSON.stringify(sneaky)).not.toContain('Jeden');
  });

  it('follows the conditions of a role: only its own entries', async () => {
    await threeArticles();

    const own = await call('own');
    expect([titles(own), own.total, own.nextStart]).toEqual([['One', 'Two'], 2, null]);
    // Fields are still there: the condition was checked against each entry.
    expect(own.archive.documents[0].notes).toBe('Private one');

    const others = await call('own', { documentIds: ['mcpferry000000000003'] });
    expect([others.count, others.total]).toEqual([0, 0]);
    const filtered = await call('own', { filters: { title: 'Three' } });
    expect(JSON.stringify(filtered)).not.toContain('Three');
  });
});
