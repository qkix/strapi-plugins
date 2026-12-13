import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

/** The MCP tools over real HTTP, next to the ones Strapi has of its own. */

const PLUGIN_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

const field = {
  type: 'customField',
  customField: 'plugin::better-blocks.better-blocks',
};

const MARKDOWN = `# Spring

A **bold** claim with [a link](https://example.com) and $E = mc^2$.

- [x] done
- [ ] to do

| Size | Price |
| ---- | ----: |
| S    | 10    |

\`\`\`ts
const a = 1;
\`\`\`
`;

let app: TestStrapiInstance;
let server: http.Server;
let url: string;
const tokens: Record<string, string> = {};

const rpc = async (
  who: string,
  method: string,
  params: Record<string, unknown> = {}
) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${tokens[who]}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = await response.text();
  return JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? body).result;
};

const call = async (name: string, args: Record<string, unknown>) => {
  const result = await rpc('writer', 'tools/call', { name, arguments: args });
  return result.isError
    ? { refused: result.content[0].text as string }
    : result.structuredContent;
};

const ourTools = async (who: string): Promise<any[]> =>
  (await rpc(who, 'tools/list')).tools.filter((tool: { name: string }) =>
    tool.name.startsWith('better_blocks_')
  );

beforeAll(async () => {
  const type = (singularName: string, attributes: Record<string, unknown>) => ({
    info: {
      singularName,
      pluralName: `${singularName}s`,
      displayName: singularName,
    },
    options: { draftAndPublish: true },
    attributes: { title: { type: 'string' }, ...attributes },
  });

  app = await createTestStrapi({
    contentTypes: {
      article: type('article', { body: field }),
      page: type('page', {
        sections: { type: 'dynamiczone', components: ['shared.text'] },
      }),
      plain: type('plain', {}),
    },
    components: {
      'shared.text': {
        info: { displayName: 'Text' },
        attributes: { content: field },
      },
    },
    plugins: { 'better-blocks': { enabled: true, resolve: PLUGIN_ROOT } },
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

  const on = (action: string, name: string, fields: string[]) => ({
    action: `plugin::content-manager.explorer.${action}`,
    subject: `api::${name}.${name}`,
    conditions: [],
    properties: { fields },
  });
  const grants: Record<string, unknown[]> = {
    writer: [
      on('create', 'article', ['title', 'body']),
      on('read', 'article', ['title', 'body']),
    ],
    reader: [on('read', 'article', ['title', 'body'])],
    plain: [on('create', 'plain', ['title'])],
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
  await new Promise((resolve) =>
    server ? server.close(resolve) : resolve(null)
  );
  await app?.destroy();
});

describe('which tokens are offered the tools', () => {
  it('only ones that may write to a Better Blocks field', async () => {
    expect((await ourTools('writer')).map((tool) => tool.name).sort()).toEqual([
      'better_blocks_from_markdown',
      'better_blocks_validate',
    ]);
    expect(await ourTools('reader')).toEqual([]);
    expect(await ourTools('plain')).toEqual([]);
  });

  it('names the fields, but not those of other content types', async () => {
    const listed = JSON.stringify(await ourTools('writer'));
    expect(listed).toContain('api::article.article body');
    expect(listed).not.toContain('api::page.page');
  });
});

describe('better_blocks_from_markdown', () => {
  it('makes a document that survives being saved with the create tool', async () => {
    const { document } = await call('better_blocks_from_markdown', {
      markdown: MARKDOWN,
    });
    expect(document.map((block: any) => block.type)).toEqual([
      'heading',
      'paragraph',
      'list',
      'table',
      'code',
    ]);
    expect(await call('better_blocks_validate', { document })).toEqual({
      status: 'valid',
      issues: [],
      unknownBlocks: [],
    });

    const created = await call('create_article', {
      data: { title: 'Spring', body: document },
    });
    const saved = await app.strapi
      .documents('api::article.article')
      .findOne({ documentId: created.data.documentId });
    expect(saved.body).toEqual(document);
  });

  it('refuses text with nothing in it', async () => {
    const result = await call('better_blocks_from_markdown', {
      markdown: '  \n ',
    });
    expect(result.refused).toContain('nothing to convert');
  });
});

describe('better_blocks_validate', () => {
  const text = [{ type: 'text', text: '' }];

  it('says where a document is broken', async () => {
    const result = await call('better_blocks_validate', {
      document: [{ type: 'heading', level: 9, children: text }],
    });
    expect(result.status).toBe('invalid');
    expect(result.issues[0].path).toBe('[0].level');
  });

  it('keeps a block it does not know apart from a broken one', async () => {
    const result = await call('better_blocks_validate', {
      document: [{ type: 'chart', children: text }],
    });
    expect(result).toEqual({
      status: 'unknown-blocks',
      issues: [],
      unknownBlocks: [
        { path: '[0].type', message: 'unknown block type "chart"' },
      ],
    });
  });
});

describe('finding the fields', () => {
  it('looks inside dynamic zones', async () => {
    const { findBetterBlocksFields } =
      await import('../../server/src/mcp/fields');
    expect(findBetterBlocksFields(app.strapi as never)).toEqual([
      { uid: 'api::article.article', path: 'body' },
      { uid: 'api::page.page', path: 'sections.content' },
    ]);
  });
});
