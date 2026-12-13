import type { Core } from '@strapi/strapi';

import { addressOf, placeholdersIn } from './address';
import { registerMcpTools } from './mcp';
import type { Move } from './services/redirects';
import type { Address } from './types';
import { PLUGIN_ID } from './uids';
import { persistTable } from './utils/persistTable';

const MOVING_ACTIONS = ['create', 'clone', 'update', 'publish'];

const bootstrap = async ({ strapi }: { strapi: Core.Strapi }) => {
  await persistTable(strapi, 'signpost_redirects');

  const addresses = strapi.config.get('plugin::signpost.addresses') as Record<string, Address>;
  warnAboutMistakes(strapi, addresses);
  registerMcpTools(strapi);

  const addressesOf = async (uid: string, documentId: string): Promise<Map<string, string>> => {
    const hasDrafts = (strapi.contentTypes as any)[uid].options?.draftAndPublish;
    const entries = await strapi.db.query(uid).findMany({
      where: { documentId, ...(hasDrafts ? { publishedAt: { $notNull: true } } : {}) },
    });

    const found = new Map<string, string>();
    for (const entry of entries) {
      try {
        const address = addressOf(addresses[uid], entry);
        if (address) found.set(entry.locale ?? '', address);
      } catch (error) {
        // Somebody is saving an article. That must work, whatever the config says.
        strapi.log.warn(
          `[signpost] could not work out the address of ${uid} ${documentId}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
    return found;
  };

  // One at a time, so that two quick renames are recorded in their order.
  let queue = Promise.resolve();
  const record = (move: Move) => {
    queue = queue
      .then(() => strapi.plugin(PLUGIN_ID).service('redirects').recordMove(move))
      .catch((error) => strapi.log.error('[signpost] could not save a redirect', error));
  };

  strapi.documents.use(async (context: any, next: any) => {
    const { action, params } = context;
    const { uid } = context.contentType;
    if (!addresses[uid] || !MOVING_ACTIONS.includes(action)) return next();

    const before = params?.documentId
      ? await addressesOf(uid, params.documentId)
      : new Map<string, string>();
    const result: any = await next();

    const documentId =
      action === 'clone' ? result?.documentId : (params?.documentId ?? result?.documentId);
    if (!documentId) return result;
    const after = await addressesOf(uid, documentId);
    const moved = [...after].some(([locale, address]) => before.get(locale) !== address);
    if (!moved) return result;

    // After the commit: a publish that is rolled back did not move anything, and
    // a redirect that fails must not take the publish with it.
    await strapi.db.transaction(async ({ onCommit }: any) => {
      onCommit(() => record({ before: action === 'clone' ? new Map() : before, after }));
    });
    return result;
  });
};

/** Loud, but not fatal: a renamed field should not stop the whole CMS from starting. */
const warnAboutMistakes = (strapi: Core.Strapi, addresses: Record<string, Address>): void => {
  for (const [uid, address] of Object.entries(addresses)) {
    const type = (strapi.contentTypes as any)[uid];
    if (!type) {
      strapi.log.warn(`[signpost] config.addresses names ${uid}, which does not exist`);
      continue;
    }
    if (typeof address !== 'string') continue;
    for (const name of placeholdersIn(address)) {
      if (name !== 'locale' && name !== 'documentId' && !type.attributes[name]) {
        strapi.log.warn(
          `[signpost] config.addresses["${uid}"] uses {${name}}, but ${uid} has no such field`
        );
      }
    }
  }
};

export default bootstrap;
