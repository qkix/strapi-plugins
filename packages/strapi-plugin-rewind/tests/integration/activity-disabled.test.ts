import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestStrapi } from '@qkix/strapi-test-harness';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const UID = 'api::article.article';

let app: TestStrapiInstance;

beforeAll(async () => {
  app = await createTestStrapi({
    contentTypes: {
      article: {
        info: { singularName: 'article', pluralName: 'articles', displayName: 'Article' },
        options: { draftAndPublish: true },
        attributes: { title: { type: 'string' } },
      },
    },
    plugins: { rewind: { enabled: true, resolve: PLUGIN_ROOT, config: { contentTypes: [UID] } } },
  } as never);
}, 120_000);

afterAll(() => app?.destroy());

it('writes nothing and offers no permission until it is switched on', async () => {
  const { strapi } = app;
  await strapi.documents(UID).create({ data: { title: 'Quiet' } });
  await strapi.service('admin::role').create({ name: 'Quiet', description: 'x' });
  await new Promise((resolve) => setTimeout(resolve, 120));

  expect(await strapi.db.query('plugin::rewind.event').count()).toBe(0);
  const { actionProvider } = strapi.admin.services.permission;
  expect(actionProvider.get('plugin::rewind.activity.read')).toBeUndefined();
});
