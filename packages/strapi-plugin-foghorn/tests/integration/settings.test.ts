import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PASSWORD = 'Testing123';

let app: TestStrapiInstance;
let server: http.Server;
let base: string;
let token: string;

const settings = async (headers: Record<string, string> = {}) => {
  const response = await fetch(`${base}/foghorn/settings`, { headers });
  return { status: response.status, body: (await response.json()) as any };
};

beforeAll(async () => {
  app = await createTestStrapi({
    contentTypes: {
      page: {
        info: { singularName: 'page', pluralName: 'pages', displayName: 'Page' },
        attributes: { title: { type: 'string' } },
      },
    },
    plugins: {
      foghorn: {
        enabled: true,
        resolve: PLUGIN_ROOT,
        config: { site: 'https://www.example.com', addresses: { 'api::page.page': '/{slug}' } },
      },
    },
  } as never);

  const { strapi } = app;
  strapi.server.mount();
  server = http.createServer(strapi.server.app.callback());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // No permissions at all: the settings say nothing about the content.
  const role = await strapi.service('admin::role').create({ name: 'Nobodies', description: 'x' });
  const email = 'nobody@example.com';
  await strapi.service('admin::user').create({
    email,
    firstname: 'Nobody',
    isActive: true,
    password: PASSWORD,
    roles: [role.id],
  });
  const response = await fetch(`${base}/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  token = ((await response.json()) as any).data.token;
}, 120_000);

afterAll(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await app?.destroy();
});

describe('the settings', () => {
  it('reach somebody who is signed in, defaults included', async () => {
    const { status, body } = await settings({ authorization: `Bearer ${token}` });
    expect(status).toBe(200);
    expect(body.data).toEqual({
      site: 'https://www.example.com',
      siteName: '',
      addresses: { 'api::page.page': '/{slug}' },
      fields: {},
    });
  });

  it('reach nobody else', async () => {
    expect((await settings()).status).toBe(401);
  });
});
