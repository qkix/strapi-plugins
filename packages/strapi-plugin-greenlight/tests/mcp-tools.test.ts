import http from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TestStrapiInstance } from '@qkix/strapi-test-harness';

import {
  PLAIN_UID,
  UID,
  bootWithGreenlight,
  plugin,
  publishedCount,
  seedWorkflow,
} from './helpers';

/**
 * Greenlight's MCP tools, over real HTTP and with tokens of real admin users.
 *
 * Two things matter here above the rest: that a limited token learns nothing
 * about a document it may not read, and that no call, by anybody, approves one.
 */

const GET = 'greenlight_get_review';
const REQUEST = 'greenlight_request_review';

let app: TestStrapiInstance;
let strapi: any;
let server: http.Server;
let url: string;
let editorId: number;
let bossId: number;
let freelancerId: number;
let reviewerRoleId: number;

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

const allTools = async (who: string): Promise<string[]> =>
  (await rpc(tokens[who], 'tools/list')).result.tools.map((tool: { name: string }) => tool.name);

const ours = (names: string[]) => names.filter((name) => name.startsWith('greenlight_')).sort();

const draft = async (title: string, uid = UID, more: Record<string, unknown> = {}) => {
  const created = await strapi.documents(uid).create({
    data: { title, createdBy: editorId, ...more },
    ...(uid === UID ? { locale: 'en' } : {}),
  });
  return created.documentId as string;
};

const of = (documentId: string, more: Record<string, unknown> = {}) => ({
  contentType: UID,
  documentId,
  ...more,
});

const stageOf = async (documentId: string, uid = UID, locale: string | null = 'en') => {
  const row = await plugin(strapi, 'assignment').get(uid, documentId, locale);
  if (!row) return null;
  const stage = await strapi.db
    .query('plugin::greenlight.stage')
    .findOne({ where: { id: row.stageId } });
  return stage.name as string;
};

/** A person with the panel open, moving a document the way the tools cannot. */
const moveTo = async (wf: any, documentId: string, name: string, comment?: string) => {
  const to = wf.stages.find((stage: any) => stage.name === name);
  const current = await plugin(strapi, 'assignment').ensure(UID, documentId, 'en');
  return plugin(strapi, 'assignment').transition({
    uid: UID,
    documentId,
    locale: 'en',
    toStageId: to.id,
    comment,
    version: current.version,
    user: {
      id: 1,
      firstname: 'Rita',
      lastname: 'Reviewer',
      roles: [{ id: 1, code: 'strapi-super-admin' }],
    },
  });
};

const transitions = () =>
  strapi.db.query('plugin::greenlight.transition').findMany({ orderBy: { id: 'asc' } });

beforeAll(async () => {
  app = await bootWithGreenlight({ serverConfig: { mcp: { enabled: true } } } as never);
  strapi = app.strapi;

  const on = (
    action: string,
    {
      subject = UID,
      locales = ['en', 'pl'] as string[] | undefined,
      conditions = [] as string[],
    } = {}
  ) => ({
    action: `plugin::content-manager.explorer.${action}`,
    subject,
    conditions,
    properties: { fields: ['title'], ...(locales ? { locales } : {}) },
  });
  const note = { subject: PLAIN_UID, locales: undefined };
  const greenlight = {
    action: 'plugin::greenlight.read',
    subject: null,
    conditions: [],
    properties: {},
  };
  const everything = [
    greenlight,
    on('read'),
    on('update'),
    on('publish'),
    on('read', note),
    on('update', note),
  ];

  // An ordinary editor, not a super admin: the stages' role lists apply to them.
  const role = async (name: string, permissions: unknown[]) => {
    const created = await strapi.service('admin::role').create({ name, description: 'x' });
    await strapi.service('admin::role').assignPermissions(created.id, permissions);
    return created.id as number;
  };
  const user = async (email: string, roleId: number) => {
    const { id } = await strapi
      .service('admin::user')
      .create({ email, firstname: 'Edith', lastname: 'Editor', isActive: true, roles: [roleId] });
    return strapi.db.query('admin::user').findOne({ where: { id }, populate: ['roles'] });
  };
  const editor = await user('editor@example.com', await role('Editors', everything));
  editorId = editor.id;
  reviewerRoleId = await role('Reviewers', [greenlight]);
  const boss = await user(
    'boss@example.com',
    (await strapi.service('admin::role').getSuperAdmin()).id
  );

  const isCreator = { conditions: ['admin::is-creator'] };
  const mine = [greenlight, on('read', isCreator), on('update', isCreator)];
  const freelancer = await user('freelancer@example.com', await role('Freelancers', mine));
  freelancerId = freelancer.id;

  const grants: Record<string, [any, unknown[]]> = {
    editor: [editor, [greenlight, on('read'), on('update')]],
    reader: [editor, [greenlight, on('read')]],
    english: [
      editor,
      [greenlight, on('read', { locales: ['en'] }), on('update', { locales: ['en'] })],
    ],
    // Works on notes, and has no business with articles.
    outsider: [editor, [greenlight, on('read', note), on('update', note)]],
    // Edits articles, but was not given Greenlight.
    noGreenlight: [editor, [on('read'), on('update')]],
    // The condition is the role's: a token keeps what its owner's role says.
    own: [freelancer, mine],
    // A super admin's token, with everything: even that approves nothing here.
    boss: [boss, everything],
  };
  bossId = boss.id;
  for (const [name, [owner, adminPermissions]] of Object.entries(grants)) {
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
  for (const name of ['assignment', 'transition', 'stage', 'workflow']) {
    await strapi.db.query(`plugin::greenlight.${name}`).deleteMany({});
  }
  await strapi.db.query(UID).deleteMany({});
  await strapi.db.query(PLAIN_UID).deleteMany({});
});

describe('which tools a token is offered', () => {
  it('needs access to Greenlight', async () => {
    expect(ours(await allTools('editor'))).toEqual([GET, REQUEST]);
    expect(ours(await allTools('reader'))).toEqual([GET, REQUEST]);
    expect(ours(await allTools('noGreenlight'))).toEqual([]);
  });

  it('refuses a token without it', async () => {
    await seedWorkflow(strapi);
    const documentId = await draft('Quarterly results');

    for (const name of [GET, REQUEST]) {
      const result = await call('noGreenlight', name, of(documentId));
      expect(result.refused).toContain(name);
    }
    expect(await stageOf(documentId)).toBeNull();
  });
});

describe('greenlight_get_review', () => {
  it('says where a document is, and what keeps it from being published', async () => {
    const wf = await seedWorkflow(strapi);
    const documentId = await draft('Quarterly results');

    const fresh = await call('reader', GET, of(documentId));
    expect(fresh).toMatchObject({
      contentType: UID,
      documentId,
      locale: 'en',
      underReview: true,
      workflow: wf.name,
      stages: [
        { name: 'Draft', approves: false },
        { name: 'In review', approves: false },
        { name: 'Approved', approves: true },
      ],
      stage: 'Draft',
      reviewer: null,
      publishable: false,
      history: [],
    });
    expect(fresh.blockedBy).toContain('"Draft"');
    expect(fresh.blockedBy).toContain('"Approved"');
    // Looking is not touching: nothing was written to answer.
    expect(await stageOf(documentId)).toBeNull();

    await moveTo(wf, documentId, 'In review');
    await moveTo(wf, documentId, 'Draft', 'The numbers in the second table are wrong.');
    const sentBack = await call('reader', GET, of(documentId));
    expect(sentBack.stage).toBe('Draft');
    expect(
      sentBack.history.map((line: any) => [line.from, line.to, line.by, line.comment])
    ).toEqual([
      ['In review', 'Draft', 'Rita Reviewer', 'The numbers in the second table are wrong.'],
      ['Draft', 'In review', 'Rita Reviewer', null],
    ]);

    await moveTo(wf, documentId, 'Approved');
    expect(await call('reader', GET, of(documentId))).toMatchObject({
      stage: 'Approved',
      publishable: true,
      blockedBy: null,
      canRequestReview: false,
    });
  });

  it('names the reviewer', async () => {
    await seedWorkflow(strapi);
    const documentId = await draft('Assigned');
    const current = await plugin(strapi, 'assignment').ensure(UID, documentId, 'en');
    await plugin(strapi, 'assignment').assign({
      uid: UID,
      documentId,
      locale: 'en',
      assigneeId: editorId,
      version: current.version,
    });

    expect((await call('reader', GET, of(documentId))).reviewer).toBe('Edith Editor');
  });

  it('says so when a content type is not under review', async () => {
    await seedWorkflow(strapi);
    const documentId = await draft('A note', PLAIN_UID);

    expect(await call('outsider', GET, { contentType: PLAIN_UID, documentId })).toMatchObject({
      underReview: false,
      publishable: true,
      canRequestReview: false,
      locale: null,
    });
  });

  it('tells apart the workflows that do not hold anything back', async () => {
    await seedWorkflow(strapi, { enforcePublishGate: false });
    const documentId = await draft('Status board');
    expect(await call('reader', GET, of(documentId))).toMatchObject({
      stage: 'Draft',
      publishable: true,
      blockedBy: null,
    });
  });

  it('says whether this token could ask for a review', async () => {
    await seedWorkflow(strapi);
    const documentId = await draft('Mine to send');

    expect(await call('editor', GET, of(documentId))).toMatchObject({
      canRequestReview: true,
      cannotRequestBecause: null,
    });
    const reader = await call('reader', GET, of(documentId));
    expect(reader.canRequestReview).toBe(false);
    expect(reader.cannotRequestBecause).toContain('may not edit');
  });
});

describe('what a limited token does not get', () => {
  it.each([GET, REQUEST])(
    '%s says nothing about a document the token may not read',
    async (name) => {
      const wf = await seedWorkflow(strapi);
      const documentId = await draft('Secret merger');
      await moveTo(wf, documentId, 'In review', 'Legal has concerns.');
      const before = await transitions();

      const hidden = await call('outsider', name, of(documentId));
      const missing = await call('outsider', name, of('doesnotexist00000000000'));
      expect(hidden.refused).toContain(`no document ${documentId}`);
      expect(missing.refused).toContain('no document doesnotexist00000000000');
      // The same words for "not yours" and "not there".
      expect(hidden.refused.replace(documentId, 'X')).toBe(
        missing.refused.replace('doesnotexist00000000000', 'X')
      );
      for (const absent of ['In review', 'Legal', 'Rita', 'Secret']) {
        expect(JSON.stringify(hidden)).not.toContain(absent);
      }
      expect(await transitions()).toEqual(before);
      expect(await stageOf(documentId)).toBe('In review');
    }
  );

  it.each([GET, REQUEST])('%s leaves out a locale the token may not read', async (name) => {
    await seedWorkflow(strapi);
    const documentId = await draft('Two languages');
    await strapi.documents(UID).update({ documentId, locale: 'pl', data: { title: 'Dwa' } });

    const result = await call('english', name, of(documentId, { locale: 'pl' }));
    expect(result.refused).toContain('you can read in pl');
    expect(await stageOf(documentId, UID, 'pl')).toBeNull();

    // In English it is theirs, and in Polish it is the full editor's.
    expect((await call('english', GET, of(documentId))).stage).toBe('Draft');
    expect((await call('editor', GET, of(documentId, { locale: 'pl' }))).locale).toBe('pl');
  });

  it.each([GET, REQUEST])('%s follows the conditions of a role', async (name) => {
    await seedWorkflow(strapi);
    const mine = await draft('Mine', UID, { createdBy: freelancerId });
    const theirs = await draft('Theirs', UID, { createdBy: bossId });

    expect((await call('own', name, of(theirs))).refused).toContain('no document');
    expect(await stageOf(theirs)).toBeNull();
    expect((await call('own', name, of(mine))).stage).toBeTruthy();
  });

  it('refuses a content type that is no content', async () => {
    for (const contentType of ['admin::user', 'plugin::greenlight.workflow', 'api::nope.nope']) {
      const result = await call('boss', GET, { contentType, documentId: 'x' });
      expect(result.refused).toContain('no document');
    }
  });
});

describe('greenlight_request_review', () => {
  it('moves a document from the first stage to the second, and records who asked', async () => {
    await seedWorkflow(strapi);
    const documentId = await draft('Ready');

    const result = await call(
      'editor',
      REQUEST,
      of(documentId, { comment: 'Please look at the intro.' })
    );
    expect(result).toMatchObject({
      requested: true,
      stage: 'In review',
      publishable: false,
      canRequestReview: false,
    });
    expect(result.history[0]).toMatchObject({
      from: 'Draft',
      to: 'In review',
      by: 'Edith Editor',
      comment: 'Please look at the intro.',
    });
    expect(await stageOf(documentId)).toBe('In review');
    expect(await transitions()).toHaveLength(1);
  });

  it('works for one locale at a time', async () => {
    await seedWorkflow(strapi);
    const documentId = await draft('Two languages');
    await strapi.documents(UID).update({ documentId, locale: 'pl', data: { title: 'Dwa' } });

    await call('editor', REQUEST, of(documentId, { locale: 'pl' }));
    expect(await stageOf(documentId, UID, 'pl')).toBe('In review');
    expect(await stageOf(documentId, UID, 'en')).toBeNull();
  });

  it('can be asked again after a reviewer sent the document back', async () => {
    const wf = await seedWorkflow(strapi);
    const documentId = await draft('Second try');
    await call('editor', REQUEST, of(documentId));
    await moveTo(wf, documentId, 'Draft', 'Not yet.');

    expect((await call('editor', REQUEST, of(documentId))).stage).toBe('In review');
  });

  it('refuses a token that may read the document but not edit it', async () => {
    await seedWorkflow(strapi);
    const documentId = await draft('Read only');

    const result = await call('reader', REQUEST, of(documentId));
    expect(result.refused).toContain('may not edit');
    expect(await stageOf(documentId)).toBeNull();
    expect(await transitions()).toEqual([]);
  });

  it('follows the roles a stage is limited to', async () => {
    await seedWorkflow(strapi, {
      stages: [
        { name: 'Draft', order: 0 },
        { name: 'In review', order: 1, rolesCanMoveTo: [reviewerRoleId] },
        { name: 'Approved', order: 2, isTerminal: true },
      ],
    });
    const documentId = await draft('Guarded');

    const result = await call('editor', REQUEST, of(documentId));
    expect(result.refused).toContain('Your role cannot move documents');
    expect((await call('editor', GET, of(documentId))).canRequestReview).toBe(false);
    expect(await transitions()).toEqual([]);
  });

  it('refuses a content type that is not under review', async () => {
    await seedWorkflow(strapi);
    const documentId = await draft('A note', PLAIN_UID);
    const result = await call('outsider', REQUEST, { contentType: PLAIN_UID, documentId });
    expect(result.refused).toContain('no review workflow');
  });
});

/**
 * The promise this plugin makes is that a document is published only after a
 * person approved it. These are the ways a client might try to get round that.
 */
describe('nothing here approves a document', () => {
  const shapes: Record<string, Array<Record<string, unknown>>> = {
    'two stages': [
      { name: 'Draft', order: 0 },
      { name: 'Approved', order: 1, isTerminal: true },
    ],
    'three stages': [
      { name: 'Draft', order: 0 },
      { name: 'In review', order: 1 },
      { name: 'Approved', order: 2, isTerminal: true },
    ],
    'four stages': [
      { name: 'Draft', order: 0 },
      { name: 'In review', order: 1 },
      { name: 'Legal', order: 2 },
      { name: 'Approved', order: 3, isTerminal: true },
    ],
    'approval in the middle': [
      { name: 'Draft', order: 0 },
      { name: 'Approved', order: 1, isTerminal: true },
      { name: 'Archived', order: 2 },
    ],
    'one stage that is not the first to approve': [
      { name: 'Draft', order: 0 },
      { name: 'In review', order: 1 },
      { name: 'Approved', order: 2, isTerminal: true },
      { name: 'Archived', order: 3 },
    ],
  };

  it('offers no tool that takes a stage, approves, rejects or assigns', async () => {
    const tools = (await rpc(tokens.boss, 'tools/list')).result.tools.filter((tool: any) =>
      tool.name.startsWith('greenlight_')
    );
    expect(tools.map((tool: any) => tool.name).sort()).toEqual([GET, REQUEST]);
    for (const tool of tools) {
      expect(Object.keys(tool.inputSchema.properties).sort()).toEqual(
        tool.name === REQUEST
          ? ['comment', 'contentType', 'documentId', 'locale']
          : ['contentType', 'documentId', 'locale']
      );
    }
  });

  it.each(Object.keys(shapes))(
    'with %s, however often it is asked, by a super admin’s token',
    async (shape) => {
      const wf = await seedWorkflow(strapi, { stages: shapes[shape] });
      const approving = wf.stages.find((stage: any) => stage.isTerminal);
      const documentId = await draft('Never approved by a tool');

      for (let attempt = 0; attempt < 4; attempt += 1) {
        await call('boss', REQUEST, of(documentId));
        const row = await plugin(strapi, 'assignment').get(UID, documentId, 'en');
        expect(row?.stageId).not.toBe(approving.id);
        // Never further than the second stage either.
        expect(wf.stages.findIndex((stage: any) => stage.id === row?.stageId)).toBeLessThan(2);
        expect((await call('boss', GET, of(documentId))).publishable).toBe(false);
      }

      await expect(strapi.documents(UID).publish({ documentId, locale: 'en' })).rejects.toThrow(
        /not been approved/
      );
      expect(await publishedCount(strapi, documentId)).toBe(0);
    }
  );

  it('refuses a call that names a stage, instead of ignoring the name', async () => {
    const wf = await seedWorkflow(strapi);
    const approving = wf.stages.find((stage: any) => stage.isTerminal);
    const documentId = await draft('Smuggled');

    for (const extra of [
      { toStageId: approving.id },
      { stageId: approving.id },
      { stage: 'Approved' },
      { to: 'Approved' },
      { version: 0, toStageId: approving.id },
    ]) {
      const result = await call('boss', REQUEST, of(documentId, extra));
      expect(result.refused, JSON.stringify(extra)).toBeTruthy();
    }
    expect(await stageOf(documentId)).toBeNull();
    expect(await transitions()).toEqual([]);
  });

  it('does not move a document that is further along, forwards or back', async () => {
    const wf = await seedWorkflow(strapi, { stages: shapes['four stages'] });

    for (const stage of ['In review', 'Legal', 'Approved']) {
      const documentId = await draft(`At ${stage}`);
      await moveTo(wf, documentId, stage);
      const before = await transitions();

      const result = await call('boss', REQUEST, of(documentId));
      expect(result.refused, stage).toBeTruthy();
      expect(await stageOf(documentId)).toBe(stage);
      expect(await transitions()).toEqual(before);
    }
  });

  it('leaves the publish tool of Strapi itself refused until a person approves', async () => {
    const wf = await seedWorkflow(strapi);
    const documentId = await draft('Through the front door');
    await call('boss', REQUEST, of(documentId));

    const publish = (await allTools('boss')).find(
      (name) => name.includes('publish') && !name.includes('unpublish') && name.includes('article')
    )!;
    expect(publish).toBeTruthy();

    const refused = await call('boss', publish, { documentId, locale: 'en' });
    expect(refused.refused).toContain('not been approved');
    expect(await publishedCount(strapi, documentId)).toBe(0);

    await moveTo(wf, documentId, 'Approved');
    const allowed = await call('boss', publish, { documentId, locale: 'en' });
    expect(allowed.refused).toBeUndefined();
    expect(await publishedCount(strapi, documentId)).toBe(1);
  });
});
