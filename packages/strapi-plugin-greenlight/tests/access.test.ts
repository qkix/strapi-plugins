import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

import { PLAIN_UID, UID, bootWithGreenlight, plugin, seedWorkflow } from './helpers';

/**
 * What the admin endpoints tell people with different roles, asked over real
 * HTTP. A review gives away a title, a stage and what was written about a
 * document, so it is for those who may open the document.
 */

let app: TestStrapiInstance;
let strapi: any;
let server: http.Server;
let base: string;
let wf: any;
let mine: string;
let theirs: string;
let note: string;
const sessions: Record<string, string> = {};
const users: Record<string, number> = {};

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

const request = async (who: string, method: string, route: string, body?: unknown) => {
  const response = await fetch(`${base}/greenlight${route}`, {
    method,
    headers: { authorization: `Bearer ${sessions[who]}`, 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  await settle();
  return { status: response.status, body: (await response.json()) as any };
};

const stage = (name: string) => wf.stages.find((candidate: any) => candidate.name === name);

const assignment = (documentId: string, uid = UID, locale: string | null = 'en') =>
  plugin(strapi, 'assignment').get(uid, documentId, locale);

const move = async (who: string, documentId: string, to = 'Approved', more = {}) =>
  request(who, 'POST', `/assignments/${UID}/${documentId}/stage`, {
    toStageId: stage(to).id,
    version: (await assignment(documentId))?.version ?? 0,
    locale: 'en',
    ...more,
  });

const queue = async (who: string, query = '') =>
  (await request(who, 'GET', `/queue?assigneeId=all${query}`)).body;

const titles = async (who: string, query = '') =>
  (await queue(who, query)).results.map((row: any) => row.title).sort();

beforeAll(async () => {
  app = await bootWithGreenlight();
  strapi = app.strapi;
  strapi.server.mount();
  server = http.createServer(strapi.server.app.callback());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const greenlight = ['read', 'assign'].map((name) => ({
    action: `plugin::greenlight.${name}`,
    subject: null,
    conditions: [],
    properties: {},
  }));
  const read = ({
    fields = ['title'],
    locales = ['en', 'pl'],
    conditions = [] as string[],
  } = {}) => ({
    action: 'plugin::content-manager.explorer.read',
    subject: UID,
    conditions,
    properties: { fields, locales },
  });
  const readNotes = { ...read(), subject: PLAIN_UID, properties: { fields: ['title'] } };

  const roles: Record<string, unknown[]> = {
    outsider: [...greenlight],
    reviewer: [...greenlight, read(), readNotes],
    notesOnly: [...greenlight, readNotes],
    polish: [...greenlight, read({ locales: ['pl'] })],
    own: [...greenlight, read({ conditions: ['admin::is-creator'] })],
    noTitle: [...greenlight, read({ fields: ['notes'] })],
    noGreenlight: [read()],
  };
  const password = 'Testing123';
  for (const [name, permissions] of Object.entries(roles)) {
    const role = await strapi.service('admin::role').create({ name, description: name });
    await strapi.service('admin::role').assignPermissions(role.id, permissions);
    const email = `${name.toLowerCase()}@example.com`;
    const user = await strapi
      .service('admin::user')
      .create({ email, firstname: name, isActive: true, password, roles: [role.id] });
    users[name] = user.id;
    const login = await fetch(`${base}/admin/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    sessions[name] = ((await login.json()) as any).data.token;
  }

  wf = await seedWorkflow(strapi, {}, [UID, PLAIN_UID]);
}, 180_000);

afterAll(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(null)));
  await app?.destroy();
});

beforeEach(async () => {
  for (const uid of [
    UID,
    PLAIN_UID,
    'plugin::greenlight.assignment',
    'plugin::greenlight.transition',
  ]) {
    await strapi.db.query(uid).deleteMany({});
  }
  const create = async (uid: string, title: string, creator: number, locale?: string) =>
    (
      await strapi
        .documents(uid)
        .create({ data: { title, createdBy: creator }, ...(locale ? { locale } : {}) })
    ).documentId as string;

  mine = await create(UID, 'Mine', users.own, 'en');
  theirs = await create(UID, 'Theirs', users.reviewer, 'en');
  note = await create(PLAIN_UID, 'Note', users.reviewer);
  await strapi.documents(UID).update({ documentId: mine, locale: 'pl', data: { title: 'Moje' } });

  const { ensure } = plugin(strapi, 'assignment');
  await ensure(UID, mine, 'en');
  await ensure(UID, theirs, 'en');
  await ensure(PLAIN_UID, note, null);
});

describe('one document', () => {
  it('shows its review to somebody who may read it, and takes a move from them', async () => {
    const { status, body } = await request(
      'reviewer',
      'GET',
      `/assignments/${UID}/${mine}?locale=en`
    );
    expect(status).toBe(200);
    expect(body.assignment.stageId).toBe(stage('Draft').id);
    expect(body.availableTargets).toHaveLength(2);

    expect((await move('reviewer', mine, 'In review', { comment: 'Look' })).status).toBe(200);
    const { history } = (
      await request('reviewer', 'GET', `/assignments/${UID}/${mine}/history?locale=en`)
    ).body;
    expect(history[0]).toMatchObject({ comment: 'Look', toStageName: 'In review' });
  });

  it.each(['outsider', 'notesOnly', 'polish', 'own'])('keeps %s out of it', async (who) => {
    await move('reviewer', theirs, 'In review', { comment: 'Secret remark' });
    const before = await assignment(theirs);

    const at = `/assignments/${UID}/${theirs}`;
    for (const route of [`${at}?locale=en`, `${at}/history?locale=en`]) {
      const { status, body } = await request(who, 'GET', route);
      expect(status).toBe(404);
      expect(JSON.stringify(body)).not.toContain('Secret remark');
    }
    expect((await move(who, theirs)).status).toBe(404);
    const assign = { assigneeId: users[who], version: before.version, locale: 'en' };
    expect((await request(who, 'POST', `${at}/assignee`, assign)).status).toBe(404);
    expect(await assignment(theirs)).toMatchObject({
      stageId: before.stageId,
      assigneeId: null,
      version: before.version,
    });
  });

  it('lets a role limited to its own entries work on those', async () => {
    expect((await move('own', mine, 'In review')).status).toBe(200);
  });

  it('makes no row for a document that does not exist', async () => {
    expect((await move('reviewer', 'doesnotexist000000000001')).status).toBe(404);
    expect(await assignment('doesnotexist000000000001')).toBeNull();
  });

  it('still opens in a locale the document does not have yet', async () => {
    const { status, body } = await request('own', 'GET', `/assignments/${UID}/${theirs}?locale=pl`);
    expect(status).toBe(200);
    expect(body).toMatchObject({ assignment: null, availableTargets: [] });
    expect(body.workflow.name).toBe(wf.name);
  });

  it('is assigned only to an active admin user', async () => {
    const assign = async (assigneeId: number | null) =>
      (
        await request('reviewer', 'POST', `/assignments/${UID}/${mine}/assignee`, {
          assigneeId,
          version: (await assignment(mine)).version,
          locale: 'en',
        })
      ).status;
    expect(await assign(987654)).toBe(400);
    expect(await assign(users.own)).toBe(200);
    expect(await assign(null)).toBe(200);
  });

  it('refuses somebody without Greenlight altogether', async () => {
    expect((await request('noGreenlight', 'GET', `/assignments/${UID}`)).status).toBe(403);
  });
});

describe('a page of documents', () => {
  const page = async (who: string) =>
    Object.keys(
      (await request(who, 'GET', `/assignments/${UID}?locale=en&documentIds=${mine},${theirs}`))
        .body.documents
    ).sort();

  it('answers only for those that may be read', async () => {
    expect(await page('reviewer')).toEqual([mine, theirs].sort());
    expect(await page('own')).toEqual([mine]);
    expect(await page('outsider')).toEqual([]);
    expect(await page('polish')).toEqual([]);
  });

  it('says whether a type is under review without naming any', async () => {
    const { body } = await request('reviewer', 'GET', `/assignments/${UID}`);
    expect(body.workflow.name).toBe(wf.name);
  });
});

describe('the queue', () => {
  it('lists what may be read, in every content type', async () => {
    expect(await titles('reviewer')).toEqual(['Mine', 'Note', 'Theirs']);
    expect(await titles('notesOnly')).toEqual(['Note']);
    expect(await titles('own')).toEqual(['Mine']);
    expect(await titles('outsider')).toEqual([]);
  });

  it('counts and cuts pages after that', async () => {
    const { pagination, results } = await queue('own', '&pageSize=1&page=1');
    expect(pagination).toMatchObject({ total: 1, pageCount: 1 });
    expect(results).toHaveLength(1);

    const first = await queue('reviewer', '&pageSize=2&page=1');
    const second = await queue('reviewer', '&pageSize=2&page=2');
    expect(first.pagination).toMatchObject({ total: 3, pageCount: 2 });
    expect(new Set([...first.results, ...second.results].map((row: any) => row.id)).size).toBe(3);
  });

  it('names a document in its own locale', async () => {
    await plugin(strapi, 'assignment').ensure(UID, mine, 'pl');
    expect(await titles('polish')).toEqual(['Moje']);
    expect(await titles('reviewer', '&locale=pl')).toEqual(['Moje']);
  });

  it('gives the id in place of a title that is hidden', async () => {
    expect(await titles('noTitle')).toEqual([mine, theirs].sort());
  });
});
