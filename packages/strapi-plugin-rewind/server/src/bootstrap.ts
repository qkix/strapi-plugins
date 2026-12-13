import type { Core } from '@strapi/strapi';

import { currentActor } from './activity/actor';
import { listenToAdmin } from './activity/adminEvents';
import { createDescriber, tracksContent, withoutLeadingSaves } from './activity/contentEvents';
import type { ActivityConfig, NewEvent } from './activity/types';
import { registerMcpTools } from './mcp';
import { EVENT_UID } from './services/activity';
import { VERSION_UID } from './services/snapshot';
import type { WrittenVersion } from './services/snapshot';
import { bufferFor, coalesce, isRestoreInProgress } from './utils/captureContext';
import type { Origin, SnapshotIntent } from './utils/captureContext';
import { backfillLabels } from './utils/backfillLabels';
import { persistTable } from './utils/persistTable';

const TRACKED_ACTIONS: Origin[] = [
  'create',
  'update',
  'clone',
  'publish',
  'unpublish',
  'discardDraft',
];

interface PluginConfig {
  contentTypes: string[];
  trackApiWrites: boolean;
  retention?: { enabled?: boolean };
  cron?: string;
  activityLog: ActivityConfig;
}

/** Set while the activity log listens for logins and account changes. */
let stop: (() => void) | null = null;

export const stopListening = (): void => {
  stop?.();
  stop = null;
};

const bootstrap = async ({ strapi }: { strapi: Core.Strapi }) => {
  const config = strapi.config.get('plugin::rewind') as PluginConfig;

  await persistTable(strapi, 'rewind_versions');
  await persistTable(strapi, 'rewind_events');
  await createIndexes(strapi);

  // Detached on purpose - see backfillLabels. A boot must not wait on a
  // cosmetic column, and nothing else depends on it having finished.
  void backfillLabels(strapi, VERSION_UID).catch((error: unknown) =>
    strapi.log.warn(
      `[rewind] could not label older versions: ${
        error instanceof Error ? error.message : String(error)
      }`
    )
  );

  scheduleThinning(strapi, config);
  registerMcpTools(strapi, config.contentTypes);

  const service = () => strapi.plugin('rewind').service('snapshot');
  const activity = () => strapi.plugin('rewind').service('activity');
  const describe = createDescriber(strapi);

  if (config.activityLog.enabled) {
    scheduleLogPruning(strapi, config);
    stopListening();
    stop = listenToAdmin(strapi, (event) => activity().record(event));
  }

  const shouldCapture = (context: any): boolean => {
    if (!TRACKED_ACTIONS.includes(context.action)) return false;

    const uid: string = context.contentType?.uid ?? context.uid ?? '';
    if (!uid.startsWith('api::')) return false;
    if (!config.contentTypes.includes(uid)) return false;

    // A restore writes through the Document Service like anything else. Left
    // alone it would record itself as an ordinary edit, on top of the version
    // it already took of the pre-restore state.
    if (isRestoreInProgress()) return false;

    if (!config.trackApiWrites) {
      const url = strapi.requestContext.get()?.request?.url;
      if (!url || !isEditorialRequest(url)) return false;
    }

    return true;
  };

  /** The versions first, so that a line in the log can point at the one it made. */
  const flush = async (intents: SnapshotIntent[], events: NewEvent[], userId: number | null) => {
    let versions: WrittenVersion[] = [];
    try {
      versions = await service().captureAll(coalesce(intents), userId);
    } catch (error) {
      strapi.log.error('[rewind] failed to record a version', error);
    }

    for (const event of withoutLeadingSaves(events)) {
      const version = versions.find(
        (candidate) =>
          candidate.contentType === event.contentType &&
          candidate.relatedDocumentId === event.relatedDocumentId &&
          (candidate.locale === event.locale || event.locale === null)
      );
      await activity().record({ ...event, versionId: version?.id ?? null });
    }
  };

  strapi.documents.use(async (context: any, next: any) => {
    const uid: string = context.contentType?.uid ?? context.uid ?? '';
    const capture = shouldCapture(context);
    const log = tracksContent(config.activityLog, uid, context.action);
    if (!capture && !log) return next();

    const locale: string | null = context.params?.locale ?? null;

    // The only state `discardDraft` leaves behind is the published one it
    // reverted to. The work it threw away has to be read before it runs.
    const before =
      capture && context.action === 'discardDraft' && context.params?.documentId
        ? await service().readRows(uid, context.params.documentId, [locale])
        : null;

    const result = await next();

    const relatedDocumentId: string =
      context.action === 'create' || context.action === 'clone'
        ? result?.documentId
        : context.params?.documentId;

    if (!relatedDocumentId) return result;

    const actor = currentActor(strapi);
    const event = log
      ? await describe(
          {
            uid,
            action: isRestoreInProgress() ? 'restore' : context.action,
            params: context.params,
          },
          result,
          actor
        )
      : null;

    await strapi.db.transaction(async ({ trx, onCommit }: any) => {
      // Buffered against the transaction, not written yet: the Content
      // Manager's update-then-publish pair lands here twice and has to leave
      // as one version.
      const buffer = bufferFor(trx);
      if (capture) {
        buffer.intents.push({
          uid,
          relatedDocumentId,
          locale,
          origin: context.action as Origin,
          before,
        });
      }
      if (event) buffer.events.push(event);

      if (buffer.flushRegistered) return;
      buffer.flushRegistered = true;

      onCommit(() => {
        // Not awaited, and after the commit: by the time this runs the
        // editor's save is already durable, so nothing here can undo it or
        // hold it up. Fail-open by shape, rather than by remembering to wrap
        // things in try/catch.
        void flush(
          buffer.intents.splice(0, buffer.intents.length),
          buffer.events.splice(0, buffer.events.length),
          // Null for anybody but an administrator: a version names its author by
          // an administrator's id. Inventing one would be worse than admitting
          // there isn't one.
          actor.type === 'admin' ? actor.id : null
        );
      });
    });

    return result;
  });
};

/**
 * Whether a request is somebody editing content, as opposed to an application
 * writing through the API.
 *
 * That is the Content Manager, and Strapi's MCP server: an AI client there acts
 * for the admin user who owns the token, through the same tools an editor has.
 * Its edits are the ones most likely to need undoing. Phrasebook belongs here
 * for the same reason: an editor pressed a button, and the translation may have
 * replaced one that somebody wrote by hand.
 */
const isEditorialRequest = (url: string): boolean =>
  /^\/(?:content-manager|mcp|phrasebook)(?:[/?]|$)/.test(url);

/**
 * Strapi will not index these for us. Every panel query filters on exactly these
 * columns in exactly this order, and the log is read and pruned by date.
 */
const createIndexes = async (strapi: Core.Strapi): Promise<void> => {
  const tableOf = (uid: string) => (strapi.db.metadata.get(uid) as { tableName: string }).tableName;

  for (const statement of [
    () =>
      `CREATE INDEX IF NOT EXISTS idx_rewind_lookup
         ON ${tableOf(VERSION_UID)} (content_type, related_document_id, locale, created_at)`,
    () =>
      `CREATE INDEX IF NOT EXISTS idx_rewind_events_date
         ON ${tableOf(EVENT_UID)} (created_at)`,
  ]) {
    try {
      await strapi.db.connection.raw(statement());
    } catch (error) {
      // A missing index is slow, not broken - never a reason to refuse to boot.
      strapi.log.warn(
        `[rewind] could not create a lookup index, queries will be slower: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
};

export default bootstrap;

/**
 * Runs the thinning nightly, once across the whole deployment.
 *
 * The lock matters because every instance behind a load balancer runs this same
 * cron: without it they all start the same scan at the same time.
 */
const scheduleThinning = (strapi: Core.Strapi, config: PluginConfig): void => {
  if (config.retention?.enabled === false) return;

  strapi.cron.add({
    rewindPrune: {
      async task() {
        const lock = strapi.plugin('rewind').service('lock');
        if (!(await lock.acquire('prune', 30 * 60 * 1000))) return;

        try {
          const result = await strapi.plugin('rewind').service('retention').prune();
          if (result.deleted > 0) {
            strapi.log.info(
              `[rewind] thinned ${result.deleted} version(s) across ${result.documents} document(s)`
            );
          }
        } catch (error) {
          strapi.log.error('[rewind] thinning failed', error);
        } finally {
          await lock.release('prune');
        }
      },
      options: { rule: config.cron ?? '0 3 * * *' },
    },
  });
};

const scheduleLogPruning = (strapi: Core.Strapi, config: PluginConfig): void => {
  if (config.activityLog.retentionDays === false) return;

  strapi.cron.add({
    rewindActivityPrune: {
      async task() {
        try {
          const deleted = await strapi.plugin('rewind').service('activity').prune();
          if (deleted > 0) {
            strapi.log.info(`[rewind] removed ${deleted} old line(s) from the activity log`);
          }
        } catch (error) {
          strapi.log.error('[rewind] tidying the activity log failed', error);
        }
      },
      options: { rule: config.cron ?? '0 3 * * *' },
    },
  });
};
