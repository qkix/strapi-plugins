import type { Core } from '@strapi/strapi';

import { createLabeller } from '../utils/versionLabel';
import type { Actor } from './actor';
import type { ActivityConfig, NewEvent } from './types';

const CONTENT_ACTIONS = [
  'create',
  'update',
  'clone',
  'publish',
  'unpublish',
  'discardDraft',
  'delete',
];

/** The site's own users are edited in the Content Manager like any entry. */
const SITE_USER = 'plugin::users-permissions.user';

export const tracksContent = (config: ActivityConfig, uid: string, action: string): boolean =>
  config.enabled &&
  CONTENT_ACTIONS.includes(action) &&
  (uid.startsWith('api::') || uid === SITE_USER) &&
  !config.ignore.includes(uid);

/**
 * Describes one Document Service call, from its answer.
 *
 * Null when it did nothing: deleting what is not there is not an event.
 */
export const createDescriber = (strapi: Core.Strapi) => {
  const labelFor = createLabeller(strapi);

  return async (
    { uid, action, params }: { uid: string; action: string; params: any },
    result: any,
    actor: Actor
  ): Promise<NewEvent | null> => {
    // Publishing, unpublishing, discarding, cloning and deleting answer with
    // one entry per locale they touched. The rest answer with the entry itself.
    const entries: any[] = Array.isArray(result?.entries) ? result.entries : [result];
    const [first] = entries;
    if (!first) return null;

    const locales = [...new Set(entries.map((entry) => entry.locale).filter(Boolean))];

    return {
      action: `entry.${action}`,
      contentType: uid,
      relatedDocumentId: result.documentId ?? params?.documentId ?? null,
      locale: locales.length === 1 ? locales[0] : null,
      label: await labelFor(uid, first),
      details: locales.length > 1 ? { locales } : null,
      actor,
    };
  };
};

/**
 * Drops the save that only led up to something else.
 *
 * Publishing in the Content Manager saves the form and publishes it, in one
 * transaction. Somebody pressed one button, so the log has one line.
 */
export const withoutLeadingSaves = (events: NewEvent[]): NewEvent[] =>
  events.filter(
    (event, index) =>
      event.action !== 'entry.update' ||
      !events
        .slice(index + 1)
        .some(
          (later) =>
            later.contentType === event.contentType &&
            later.relatedDocumentId === event.relatedDocumentId &&
            (later.locale === event.locale || later.locale === null)
        )
  );
