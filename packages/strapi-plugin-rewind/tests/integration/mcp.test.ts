import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

/**
 * Writes made by an AI client through Strapi's own MCP server, with
 * `trackApiWrites` left at its default.
 *
 * Sent over real HTTP, because the thing under test is how Rewind recognises
 * the request: calling the Document Service directly would carry no url and no
 * user, and prove nothing.
 */

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const UID = 'api::article.article';
const VERSION_UID = 'plugin::rewind.version';

let app: TestStrapiInstance;
let server: http.Server;
let url: string;
let token: string;
let userId: number;

const versions = () =>
  app.strapi.db.query(VERSION_UID).findMany({
    where: { contentType: UID },
    orderBy: { id: 'asc' },
  });

/** The snapshot lands in a commit hook, which resolves just after the write. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

const callTool = async (name: string, args: Record<string, unknown>) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });

  // Streamable HTTP answers with a single server-sent event.
  const body = await response.text();
  const json = body.match(/^data: (.*)$/m)?.[1] ?? body;
  const message = JSON.parse(json);

  if (message.error || message.result?.isError) {
    throw new Error(`MCP call "${name}" failed: ${json}`);
  }
  await settle();
  return message.result.structuredContent;
};

beforeAll(async () => {
  app = await createTestStrapi({
    contentTypes: {
      article: {
        info: {
          singularName: 'article',
          pluralName: 'articles',
          displayName: 'Article',
        },
        options: { draftAndPublish: true },
        attributes: { title: { type: 'string' } },
      },
    },
    plugins: {
      rewind: {
        enabled: true,
        resolve: PLUGIN_ROOT,
        config: { contentTypes: [UID], activityLog: { enabled: true } },
      },
    },
    serverConfig: { mcp: { enabled: true } },
  });

  const { strapi } = app;

  const superAdmin = await strapi.service('admin::role').getSuperAdmin();
  const user = await strapi.service('admin::user').create({
    email: 'mcp@example.com',
    firstname: 'Mcp',
    isActive: true,
    roles: [superAdmin.id],
  });
  userId = user.id;

  const fields = ['title'];
  const permission = (action: string, properties = {}) => ({
    action: `plugin::content-manager.explorer.${action}`,
    subject: UID,
    conditions: [],
    properties,
  });
  const created = await strapi.service('admin::api-token-admin').create(
    {
      name: 'mcp',
      kind: 'admin',
      lifespan: null,
      adminPermissions: [
        permission('read', { fields }),
        permission('create', { fields }),
        permission('update', { fields }),
        permission('publish'),
      ],
    },
    await strapi.db.query('admin::user').findOne({ where: { id: userId }, populate: ['roles'] })
  );
  token = created.accessKey;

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
  await app.strapi.db.query(VERSION_UID).deleteMany({});
  await app.strapi.db.query(UID).deleteMany({});
});

describe('writes through the MCP server', () => {
  it('records a create, and who owns the token', async () => {
    await callTool('create_article', { data: { title: 'Written by an agent' } });

    const rows = await versions();
    expect(rows).toHaveLength(1);
    expect(rows[0].origin).toBe('create');
    expect(rows[0].data.title).toBe('Written by an agent');
    expect(rows[0].userId).toBe(userId);
  });

  it('names that owner in the activity log, and says it came through an AI client', async () => {
    const { data } = await callTool('create_article', { data: { title: 'From an AI client' } });
    const event = await app.strapi.db
      .query('plugin::rewind.event')
      .findOne({ where: { relatedDocumentId: data.documentId } });
    expect(event).toMatchObject({
      action: 'entry.create',
      actorType: 'admin',
      actorId: userId,
      actorName: 'Mcp',
      source: 'mcp',
    });
  });

  it('records an update and a publish', async () => {
    const article = await app.strapi.documents(UID).create({ data: { title: 'By hand' } });
    await settle();

    await callTool('update_article', {
      documentId: article.documentId,
      data: { title: 'Changed by an agent' },
    });
    await callTool('publish_article', { documentId: article.documentId });

    expect((await versions()).map((row: { origin: string }) => row.origin)).toEqual([
      'update',
      'publish',
    ]);
  });

  it('records a translation saved with Phrasebook', async () => {
    // Phrasebook is not a dependency, so its request is played back by url.
    const asRequest = (requestUrl: string) =>
      app.strapi.requestContext.run(
        { request: { url: requestUrl }, state: { user: { id: userId } } },
        () => app.strapi.documents(UID).create({ data: { title: requestUrl } })
      );
    await asRequest('/phrasebook/apply');
    await asRequest('/phrasebooks');
    await asRequest('/api/articles');
    await settle();

    const rows = await versions();
    expect(rows.map((row: any) => [row.data.title, row.userId])).toEqual([
      ['/phrasebook/apply', userId],
    ]);
  });

  it('still ignores writes from anywhere else', async () => {
    await app.strapi.documents(UID).create({ data: { title: 'Programmatic' } });
    await settle();

    expect(await versions()).toHaveLength(0);
  });
});
