import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

import {
  ARTICLE,
  AUTHOR,
  HOMEPAGE,
  LINK,
  PLUGIN_PATH,
  QUOTE,
  SEO,
  bootWithBlueprint,
} from './helpers';

/**
 * Blueprint's MCP tool, over real HTTP and with tokens of real admin users,
 * because what matters most here is what a limited token is refused.
 */

const TOOL = 'blueprint_describe_schema';
const SECRET = 'api::secret.secret';

let app: TestStrapiInstance;
let server: http.Server;
let url: string;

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
  const message = await rpc(tokens[who], 'tools/call', { name: TOOL, arguments: args });
  if (message.error) return { refused: message.error.message as string };
  if (message.result.isError) return { refused: message.result.content[0].text as string };
  return message.result.structuredContent;
};

const toolNames = async (who: string): Promise<string[]> =>
  (await rpc(tokens[who], 'tools/list')).result.tools
    .map((tool: { name: string }) => tool.name)
    .filter((name: string) => name.startsWith('blueprint_'));

const uids = (list: { uid: string }[]) => list.map((item) => item.uid).sort();
const fieldOf = (list: any[], uid: string, name: string) =>
  list.find((item) => item.uid === uid).fields.find((field: any) => field.name === name);

beforeAll(async () => {
  const localized = { i18n: { localized: true } };
  app = await bootWithBlueprint({
    contentTypes: {
      article: {
        info: { singularName: 'article', pluralName: 'articles', displayName: 'Article' },
        options: { draftAndPublish: true },
        pluginOptions: localized,
        attributes: {
          title: { type: 'string', required: true, pluginOptions: localized },
          author: {
            type: 'relation',
            relation: 'manyToOne',
            target: AUTHOR,
            inversedBy: 'articles',
          },
          seo: { type: 'component', component: SEO, repeatable: false },
          body: { type: 'dynamiczone', components: [QUOTE, SEO] },
        },
      },
      author: {
        info: { singularName: 'author', pluralName: 'authors', displayName: 'Author' },
        attributes: {
          name: { type: 'string' },
          articles: {
            type: 'relation',
            relation: 'oneToMany',
            target: ARTICLE,
            mappedBy: 'author',
          },
          links: { type: 'component', component: LINK, repeatable: true },
        },
      },
      homepage: {
        kind: 'singleType',
        info: { singularName: 'homepage', pluralName: 'homepages', displayName: 'Homepage' },
        attributes: { headline: { type: 'string' } },
      },
      secret: {
        info: { singularName: 'secret', pluralName: 'secrets', displayName: 'Secret' },
        attributes: { codename: { type: 'string' } },
      },
    },
    locales: [{ code: 'en', name: 'English (en)' }],
    plugins: {
      blueprint: {
        enabled: true,
        resolve: PLUGIN_PATH,
        config: { exclude: [SECRET] },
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

  const grants: Record<string, unknown[]> = {
    viewer: [{ action: 'plugin::blueprint.read', subject: null, conditions: [], properties: {} }],
    // Reads and writes articles, but was not given the diagram.
    editor: ['read', 'create', 'update'].map((action) => ({
      action: `plugin::content-manager.explorer.${action}`,
      subject: ARTICLE,
      conditions: [],
      properties: { fields: ['title'], locales: ['en'] },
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
}, 180_000);

afterAll(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  await app?.destroy();
});

describe('who gets the tool', () => {
  it('is offered with the permission that guards the diagram, and not without it', async () => {
    expect(await toolNames('viewer')).toEqual([TOOL]);
    expect(await toolNames('editor')).toEqual([]);
  });

  it('refuses a token without that permission, and tells it nothing', async () => {
    const result = await call('editor');
    expect(result.refused).toContain(TOOL);
    expect(JSON.stringify(result)).not.toContain('api::');
  });

  it('refuses somebody without a token', async () => {
    const message = await rpc('not-a-token', 'tools/call', { name: TOOL, arguments: {} });
    expect(message.result).toBeUndefined();
  });
});

describe('the schema it describes', () => {
  it('lists the project’s content types and components, with their fields', async () => {
    const result = await call('viewer');

    expect(uids(result.contentTypes)).toEqual([ARTICLE, AUTHOR, HOMEPAGE]);
    expect(uids(result.components)).toEqual([LINK, QUOTE, SEO]);
    expect(result.unknown).toEqual([]);

    const article = result.contentTypes.find((type: any) => type.uid === ARTICLE);
    expect(article).toMatchObject({
      name: 'Article',
      kind: 'collectionType',
      draftAndPublish: true,
      localized: true,
    });
    expect(article.fields.map((field: any) => field.name)).toEqual([
      'title',
      'author',
      'seo',
      'body',
    ]);
    expect(result.contentTypes.find((type: any) => type.uid === HOMEPAGE)).toMatchObject({
      kind: 'singleType',
      draftAndPublish: false,
      localized: false,
    });
  });

  it('says where each field leads', async () => {
    const { contentTypes, components } = await call('viewer');

    expect(fieldOf(contentTypes, ARTICLE, 'title')).toEqual({
      name: 'title',
      type: 'string',
      required: true,
    });
    expect(fieldOf(contentTypes, ARTICLE, 'author')).toEqual({
      name: 'author',
      type: 'relation',
      relation: 'manyToOne',
      target: AUTHOR,
    });
    // The side that does not own the relation still says what it points at.
    expect(fieldOf(contentTypes, AUTHOR, 'articles')).toMatchObject({ target: ARTICLE });
    expect(fieldOf(contentTypes, ARTICLE, 'seo')).toEqual({
      name: 'seo',
      type: 'component',
      component: SEO,
    });
    expect(fieldOf(contentTypes, AUTHOR, 'links')).toMatchObject({
      component: LINK,
      repeatable: true,
    });
    expect(fieldOf(contentTypes, ARTICLE, 'body')).toMatchObject({ components: [QUOTE, SEO] });
    expect(fieldOf(components, SEO, 'canonical')).toMatchObject({ component: LINK });
  });

  it('lists each link once', async () => {
    const { links } = await call('viewer');
    const line = (link: any) => `${link.from} ${link.field} ${link.to} ${link.kind} ${link.many}`;

    expect(links.map(line).sort()).toEqual(
      [
        `${ARTICLE} author ${AUTHOR} relation false`,
        `${ARTICLE} seo ${SEO} component false`,
        `${ARTICLE} body ${QUOTE} dynamiczone true`,
        `${ARTICLE} body ${SEO} dynamiczone true`,
        `${AUTHOR} links ${LINK} component true`,
        `${SEO} canonical ${LINK} component false`,
      ].sort()
    );
  });

  it('never shows what the project excluded, whatever is asked', async () => {
    for (const args of [{}, { includePluginTypes: true }, { uids: [SECRET] }]) {
      const result = await call('viewer', args);
      expect(JSON.stringify({ ...result, unknown: [] })).not.toContain('secret');
      expect(JSON.stringify(result)).not.toContain('codename');
    }
    expect((await call('viewer', { uids: [SECRET] })).unknown).toEqual([SECRET]);
  });

  it('leaves out the types of Strapi and of plugins unless asked', async () => {
    const own = await call('viewer');
    expect(JSON.stringify(own)).not.toContain('admin::');
    expect(JSON.stringify(own)).not.toContain('createdAt');

    const all = await call('viewer', { includePluginTypes: true, includeDefaultFields: true });
    expect(uids(all.contentTypes)).toEqual(expect.arrayContaining(['plugin::upload.file']));
    expect(fieldOf(all.contentTypes, ARTICLE, 'createdAt')).toMatchObject({ type: 'datetime' });
  });

  it('can leave out components', async () => {
    const result = await call('viewer', { includeComponents: false });
    expect(result.components).toEqual([]);
    expect(result.links.map((link: any) => link.kind)).toEqual(['relation']);
    // The field is still there, and still says which component it holds.
    expect(fieldOf(result.contentTypes, ARTICLE, 'seo')).toMatchObject({ component: SEO });
  });

  it('narrows to the types asked for, and keeps their links', async () => {
    const result = await call('viewer', { uids: [AUTHOR, 'api::nope.nope'] });

    expect(uids(result.contentTypes)).toEqual([AUTHOR]);
    expect(result.components).toEqual([]);
    expect(result.unknown).toEqual(['api::nope.nope']);
    expect(result.links.map((link: any) => `${link.from} ${link.to}`).sort()).toEqual([
      `${ARTICLE} ${AUTHOR}`,
      `${AUTHOR} ${LINK}`,
    ]);
  });

  it('returns no entries', async () => {
    await app.strapi.documents(ARTICLE as never).create({ data: { title: 'Top secret draft' } });
    expect(JSON.stringify(await call('viewer'))).not.toContain('Top secret');
  });
});
