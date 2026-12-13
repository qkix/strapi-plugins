import { fileURLToPath } from 'node:url';

import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { startFakeProvider } from './fake-provider';
import type { FakeProvider } from './fake-provider';

/**
 * The whole trip, against a real Strapi. Whether a relation survives, or a role
 * limited to one locale is refused, is a fact about Strapi and not about us.
 */

const PLUGIN_PATH = fileURLToPath(new URL('..', import.meta.url));
const ARTICLE = 'api::article.article';
const AUTHOR = 'api::author.author';
const TAG = 'api::tag.tag';
const LOCALIZED = { i18n: { localized: true } };

let app: TestStrapiInstance;
let fake: FakeProvider;
let admin: any;

const strapi = () => app.strapi;
const service = () => strapi().plugin('phrasebook').service('translation');

const actorFor = async (user: any) => ({
  user,
  userAbility: await strapi().service('admin::permission').engine.generateUserAbility(user),
});

/** An account with a role made of the given Content Manager permissions. */
const editor = async (name: string, permissions: unknown[]) => {
  const role = await strapi().service('admin::role').create({ name, description: name });
  await strapi().service('admin::role').assignPermissions(role.id, permissions);
  const { id } = await strapi()
    .service('admin::user')
    .create({ email: `${name}@example.com`, firstname: name, isActive: true, roles: [role.id] });
  return actorFor(
    await strapi()
      .db.query('admin::user')
      .findOne({ where: { id }, populate: ['roles'] })
  );
};

const upload = () =>
  strapi()
    .db.query('plugin::upload.file')
    .create({
      data: {
        name: 'a.png',
        hash: 'a',
        ext: '.png',
        mime: 'image/png',
        size: 1,
        url: '/a.png',
        provider: 'local',
        folderPath: '/',
      },
    });

const create = (uid: string, data: Record<string, unknown>, locale = 'en') =>
  strapi().documents(uid).create({ data, locale });

const readArticle = (documentId: string, locale: string, status = 'draft') =>
  strapi()
    .documents(ARTICLE)
    .findOne({
      documentId,
      locale,
      status,
      populate: {
        cover: true,
        author: true,
        tags: true,
        seo: { populate: '*' },
        blocks: { on: { 'shared.quote': { populate: '*' } } },
        owned: true,
      },
    });

const jobFor = (documentId: string, targetLocale = 'pl') => ({
  uid: ARTICLE,
  documentId,
  sourceLocale: 'en',
  targetLocale,
});

const translate = async (documentId: string, options: { actor?: any; fields?: string[] } = {}) => {
  const actor = options.actor ?? admin;
  const job = jobFor(documentId);
  const preview = await service().preview(job, actor);
  const translations = Object.fromEntries(
    preview.fields.flatMap((field: any) => field.segments.map((s: any) => [s.id, s.markup]))
  );
  const fields = options.fields ?? preview.fields.map((field: any) => field.name);
  const result = await service().apply({ ...job, hash: preview.hash, fields, translations }, actor);
  return { preview, result };
};

beforeAll(async () => {
  fake = await startFakeProvider();
  app = await createTestStrapi({
    contentTypes: {
      article: {
        info: { singularName: 'article', pluralName: 'articles', displayName: 'Article' },
        options: { draftAndPublish: true },
        pluginOptions: LOCALIZED,
        attributes: {
          title: { type: 'string', required: true, pluginOptions: LOCALIZED },
          body: { type: 'richtext', pluginOptions: LOCALIZED },
          content: { type: 'blocks', pluginOptions: LOCALIZED },
          internal: { type: 'string', private: true, pluginOptions: LOCALIZED },
          sku: { type: 'string', pluginOptions: LOCALIZED },
          shared: { type: 'string' },
          views: { type: 'integer', pluginOptions: LOCALIZED },
          cover: { type: 'media', multiple: false, pluginOptions: LOCALIZED },
          seo: { type: 'component', component: 'shared.seo', pluginOptions: LOCALIZED },
          blocks: { type: 'dynamiczone', components: ['shared.quote'], pluginOptions: LOCALIZED },
          author: { type: 'relation', relation: 'manyToOne', target: AUTHOR },
          tags: { type: 'relation', relation: 'manyToMany', target: TAG },
          owned: { type: 'relation', relation: 'oneToOne', target: AUTHOR, inversedBy: 'owner' },
        },
      },
      author: {
        info: { singularName: 'author', pluralName: 'authors', displayName: 'Author' },
        attributes: {
          name: { type: 'string' },
          owner: { type: 'relation', relation: 'oneToOne', target: ARTICLE, mappedBy: 'owned' },
        },
      },
      tag: {
        info: { singularName: 'tag', pluralName: 'tags', displayName: 'Tag' },
        pluginOptions: LOCALIZED,
        attributes: { name: { type: 'string', pluginOptions: LOCALIZED } },
      },
    },
    components: {
      'shared.seo': {
        info: { displayName: 'Seo' },
        attributes: {
          metaTitle: { type: 'string' },
          keywords: { type: 'string' },
          image: { type: 'media', multiple: false },
        },
      },
      'shared.quote': {
        info: { displayName: 'Quote' },
        attributes: {
          text: { type: 'text' },
          author: { type: 'relation', relation: 'oneToOne', target: AUTHOR },
          tag: { type: 'relation', relation: 'oneToOne', target: TAG },
        },
      },
    },
    locales: [
      { code: 'en', name: 'English' },
      { code: 'pl', name: 'Polish' },
      { code: 'de', name: 'German' },
    ],
    plugins: {
      phrasebook: {
        enabled: true,
        resolve: PLUGIN_PATH,
        config: {
          provider: 'openai',
          model: 'local',
          baseUrl: `${fake.url}/v1`,
          glossary: ['Strapi'],
          skipFields: [`${ARTICLE}.sku`, 'shared.seo.keywords'],
        },
      },
    },
  });

  const superAdmin = await strapi().service('admin::role').getSuperAdmin();
  const { id } = await strapi()
    .service('admin::user')
    .create({ email: 'a@example.com', firstname: 'A', isActive: true, roles: [superAdmin.id] });
  admin = await actorFor(
    await strapi()
      .db.query('admin::user')
      .findOne({ where: { id }, populate: ['roles'] })
  );
}, 120_000);

afterAll(async () => {
  await app?.destroy();
  await fake?.stop();
});

beforeEach(() => fake.reset());

describe('a locale that does not exist yet', () => {
  it('translates the text and carries everything else across', async () => {
    const file = await upload();
    const author = await create(AUTHOR, { name: 'Ann' });
    const article = await create(ARTICLE, {
      title: 'hello Strapi',
      body: '<p>some <strong>bold</strong> text</p>',
      content: [{ type: 'paragraph', children: [{ type: 'text', text: 'a block' }] }],
      internal: 'private note',
      sku: 'abc-def',
      shared: 'same everywhere',
      views: 7,
      cover: file.id,
      author: author.documentId,
      seo: { metaTitle: 'meta', keywords: 'one, two', image: file.id },
      blocks: [{ __component: 'shared.quote', text: 'quoted', author: author.documentId }],
    });

    const { preview } = await translate(article.documentId);
    expect(preview).toMatchObject({ targetExists: false, goesLive: false, droppedRelations: [] });

    const polish = await readArticle(article.documentId, 'pl');
    expect(polish).toMatchObject({
      title: 'HELLO Strapi',
      body: '<p>SOME <strong>BOLD</strong> TEXT</p>',
      content: [{ type: 'paragraph', children: [{ type: 'text', text: 'A BLOCK' }] }],
      internal: 'PRIVATE NOTE',
      sku: 'abc-def',
      shared: 'same everywhere',
      views: 7,
      cover: { id: file.id },
      author: { documentId: author.documentId },
      seo: { metaTitle: 'META', keywords: 'one, two', image: { id: file.id } },
      blocks: [{ text: 'QUOTED', author: { documentId: author.documentId } }],
    });

    // The source is untouched, and the two do not share component rows.
    const english = await readArticle(article.documentId, 'en');
    expect(english).toMatchObject({
      title: 'hello Strapi',
      cover: { id: file.id },
      author: { documentId: author.documentId },
      seo: { metaTitle: 'meta', image: { id: file.id } },
      blocks: [{ text: 'quoted', author: { documentId: author.documentId } }],
    });
    expect(english.seo.id).not.toBe(polish.seo.id);
  });

  it('never publishes', async () => {
    const article = await create(ARTICLE, { title: 'live' });
    await strapi().documents(ARTICLE).publish({ documentId: article.documentId, locale: 'en' });
    await translate(article.documentId);

    expect(await readArticle(article.documentId, 'pl', 'published')).toBeNull();
    expect((await readArticle(article.documentId, 'pl')).title).toBe('LIVE');
  });

  it('leaves out relations the target locale cannot have, and says which', async () => {
    const author = await create(AUTHOR, { name: 'Owned' });
    const both = await create(TAG, { name: 'both' });
    await strapi()
      .documents(TAG)
      .update({ documentId: both.documentId, locale: 'pl', data: { name: 'oba' } });
    const englishOnly = await create(TAG, { name: 'only' });

    const article = await create(ARTICLE, {
      title: 'related',
      tags: [both.documentId, englishOnly.documentId],
      owned: author.documentId,
      blocks: [{ __component: 'shared.quote', text: 'q', tag: englishOnly.documentId }],
    });
    const { preview } = await translate(article.documentId);
    expect([...preview.droppedRelations].sort()).toEqual(['blocks[0].tag', 'owned', 'tags']);

    const polish = await readArticle(article.documentId, 'pl');
    expect(polish.tags.map((tag: any) => tag.name)).toEqual(['oba']);
    // One author, one owner: taking it would have emptied the English version.
    const english = await readArticle(article.documentId, 'en');
    expect(english.owned.documentId).toBe(author.documentId);
    expect(english.tags).toHaveLength(2);
  });
});

describe('a locale that already exists', () => {
  it('writes only the chosen fields and says what it would replace', async () => {
    const article = await create(ARTICLE, { title: 'new title', internal: 'note', views: 1 });
    await strapi()
      .documents(ARTICLE)
      .update({
        documentId: article.documentId,
        locale: 'pl',
        data: { title: 'po polsku', views: 99 },
      });

    const { preview } = await translate(article.documentId, { fields: ['internal'] });
    expect(preview.targetExists).toBe(true);
    expect(preview.fields.map((f: any) => [f.name, f.replaces])).toEqual([
      ['title', true],
      ['internal', false],
    ]);
    expect(await readArticle(article.documentId, 'pl')).toMatchObject({
      title: 'po polsku',
      internal: 'NOTE',
      views: 99,
    });
  });
});

describe('what it refuses', () => {
  const applyWith = async (change: (body: any) => void, actor = admin) => {
    const article = await create(ARTICLE, { title: 'see **x**', body: 'a [link](/x)' });
    const job = jobFor(article.documentId);
    const preview = await service().preview(job, actor);
    const body = {
      ...job,
      hash: preview.hash,
      fields: ['title', 'body'],
      translations: Object.fromEntries(
        preview.fields.flatMap((field: any) => field.segments.map((s: any) => [s.id, s.markup]))
      ),
    };
    change(body);
    return service().apply(body, actor);
  };

  it('a translation that no longer matches the original', async () => {
    await expect(
      applyWith((body) => {
        body.hash = 'old';
      })
    ).rejects.toThrow(/was changed/);
  });

  it('a translation with a link taken out or a segment missing', async () => {
    await expect(
      applyWith((body) => {
        body.translations[2] = 'no link';
      })
    ).rejects.toThrow(/does not fit/);
    await expect(
      applyWith((body) => {
        delete body.translations[2];
      })
    ).rejects.toThrow(/does not fit/);
  });

  it('an unknown or identical locale', async () => {
    const article = await create(ARTICLE, { title: 'x' });
    await expect(service().preview(jobFor(article.documentId, 'fr'), admin)).rejects.toThrow();
    await expect(service().preview(jobFor(article.documentId, 'en'), admin)).rejects.toThrow();
  });

  it('a role that may not write the target locale, before anything is sent', async () => {
    const grant = (action: string, locales: string[], fields = ['title', 'body']) => ({
      action: `plugin::content-manager.explorer.${action}`,
      subject: ARTICLE,
      properties: { fields, locales },
      conditions: [],
    });
    const german = await editor('german', [
      grant('read', ['en', 'de']),
      grant('create', ['de']),
      grant('update', ['de']),
    ]);
    const article = await create(ARTICLE, { title: 'x' });

    await expect(service().preview(jobFor(article.documentId, 'pl'), german)).rejects.toThrow();
    expect(fake.requests).toHaveLength(0);
    await expect(service().preview(jobFor(article.documentId, 'de'), german)).resolves.toBeTruthy();

    const { locales } = await service().status(ARTICLE, article.documentId, german);
    expect(locales.map((l: any) => [l.code, l.writable])).toEqual([
      ['en', false],
      ['pl', false],
      ['de', true],
    ]);
  });

  it('sending or writing fields the role cannot see', async () => {
    const permission = (action: string) => ({
      action: `plugin::content-manager.explorer.${action}`,
      subject: ARTICLE,
      properties: { fields: ['title', 'tags'], locales: ['en', 'pl'] },
      conditions: [],
    });
    const limited = await editor('limited', ['read', 'create', 'update'].map(permission));
    const tag = await create(TAG, { name: 'x' });
    await strapi()
      .documents(TAG)
      .update({ documentId: tag.documentId, locale: 'pl', data: { name: 'y' } });
    const article = await create(ARTICLE, {
      title: 'open',
      internal: 'classified',
      tags: [tag.documentId],
    });

    const { preview } = await translate(article.documentId, { actor: limited });
    expect(preview.fields.map((field: any) => field.name)).toEqual(['title']);
    expect(JSON.stringify(fake.requests)).not.toContain('classified');

    const polish = await readArticle(article.documentId, 'pl');
    expect(polish).toMatchObject({ title: 'OPEN', internal: null });
  });
});
