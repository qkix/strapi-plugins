import type { Core } from '@strapi/strapi';

import { adminName } from '../activity/actor';
import type { Actor } from '../activity/actor';
import type { ActivityConfig, NewEvent } from '../activity/types';
import { VERSION_UID } from './snapshot';

export const EVENT_UID = 'plugin::rewind.event';

export interface ActivityFilters {
  /** `admin:3`, `server:` - the kind of actor and its id. */
  actor?: string;
  action?: string;
  contentType?: string;
  from?: string;
  to?: string;
}

const DELETE_BATCH = 500;
const EXPORT_BATCH = 1000;
/** What a browser can comfortably be handed as one file. */
export const EXPORT_LIMIT = 50_000;

const COLUMNS = [
  'time',
  'action',
  'actor type',
  'actor id',
  'actor',
  'source',
  'content type',
  'document id',
  'locale',
  'subject',
  'details',
];

/**
 * One CSV cell. A title is whatever an editor typed, and a spreadsheet runs a
 * cell that starts like a formula - so those get an apostrophe in front.
 */
export const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const whereFrom = ({ actor, action, contentType, from, to }: ActivityFilters) => {
  const [actorType, actorId] = actor?.split(':') ?? [];
  return {
    ...(actorType ? { actorType, actorId: actorId ? Number(actorId) : null } : {}),
    ...(action ? { action } : {}),
    ...(contentType ? { contentType } : {}),
    ...(from || to
      ? {
          createdAt: {
            ...(from ? { $gte: new Date(from) } : {}),
            ...(to ? { $lt: new Date(to) } : {}),
          },
        }
      : {}),
  };
};

const activity = ({ strapi }: { strapi: Core.Strapi }) => {
  const query = () => strapi.db.query(EVENT_UID);

  const typeInfo = (uid: string | null) => {
    const type = uid ? (strapi.contentTypes as any)[uid] : undefined;
    return uid ? { uid, name: type?.info?.displayName ?? uid, kind: type?.kind ?? null } : null;
  };

  /** Strapi's MCP server says which administrator a token belongs to by id alone. */
  const nameFor = async ({ type, id, name }: Actor): Promise<string | null> => {
    if (name || type !== 'admin' || !id) return name;
    return adminName(await strapi.db.query('admin::user').findOne({ where: { id } }));
  };

  /** Which of these documents can still be opened. */
  const documentsLeft = async (rows: any[]): Promise<Set<string>> => {
    const idsByType = new Map<string, Set<string>>();
    for (const { contentType: uid, relatedDocumentId } of rows) {
      if (!relatedDocumentId || !(strapi.contentTypes as any)[uid]) continue;
      idsByType.set(uid, (idsByType.get(uid) ?? new Set()).add(relatedDocumentId));
    }
    const found = await Promise.all(
      [...idsByType].map(([uid, ids]) =>
        strapi.db
          .query(uid)
          .findMany({ select: ['documentId'], where: { documentId: { $in: [...ids] } } })
      )
    );
    return new Set(found.flat().map((row: any) => row.documentId));
  };

  return {
    /** Never throws: it runs after the fact, and the fact stands either way. */
    async record({ actor, ...event }: NewEvent): Promise<void> {
      try {
        await query().create({
          data: {
            ...event,
            label: event.label?.slice(0, 255) ?? null,
            actorType: actor.type,
            actorId: actor.id,
            actorName: (await nameFor(actor))?.slice(0, 255) ?? null,
            source: actor.source,
          },
        });
      } catch (error) {
        strapi.log.error(`[rewind] failed to record "${event.action}" in the activity log`, error);
      }
    },

    async find(filters: ActivityFilters, page: number, pageSize: number) {
      const where = whereFrom(filters);
      const [rows, total] = await Promise.all([
        query().findMany({
          where,
          orderBy: { id: 'desc' },
          limit: pageSize,
          offset: (page - 1) * pageSize,
        }),
        query().count({ where }),
      ]);

      // Versions are thinned out over time, and the log outlives them.
      const ids = rows.map((row: any) => row.versionId).filter(Boolean);
      const kept = ids.length
        ? await strapi.db
            .query(VERSION_UID)
            .findMany({ select: ['id'], where: { id: { $in: ids } } })
        : [];
      const existing = new Set(kept.map((row: any) => row.id));
      const documents = await documentsLeft(rows);

      return {
        data: rows.map((row: any) => ({
          id: row.id,
          createdAt: row.createdAt,
          action: row.action,
          contentType: typeInfo(row.contentType),
          documentId: row.relatedDocumentId,
          exists: documents.has(row.relatedDocumentId),
          locale: row.locale,
          label: row.label,
          actor: { type: row.actorType, id: row.actorId, name: row.actorName },
          source: row.source,
          details: row.details,
          versionId: existing.has(row.versionId) ? row.versionId : null,
        })),
        meta: { page, pageSize, total, pageCount: Math.ceil(total / pageSize) },
      };
    },

    /** What there is to filter by - only things that are in the log. */
    async options() {
      const { tableName } = strapi.db.metadata.get(EVENT_UID) as { tableName: string };
      const rows = () => strapi.db.connection(tableName);

      const [actions, types, latest] = await Promise.all([
        rows().distinct('action').orderBy('action'),
        rows().distinct('content_type').whereNotNull('content_type'),
        rows().max('id as id').groupBy('actor_type', 'actor_id'),
      ]);
      // Each actor once, under the name they used last.
      const actors = await query().findMany({
        select: ['actorType', 'actorId', 'actorName'],
        where: { id: { $in: latest.map((row: any) => row.id) } },
        orderBy: { actorName: 'asc' },
      });

      return {
        actions: actions.map((row: any) => row.action),
        contentTypes: types
          .map((row: any) => typeInfo(row.content_type)!)
          .sort((a: any, b: any) => a.name.localeCompare(b.name)),
        actors: actors.map((row: any) => ({
          type: row.actorType,
          id: row.actorId,
          name: row.actorName,
        })),
      };
    },

    async exportCsv(filters: ActivityFilters) {
      const lines = [COLUMNS.join(',')];
      let before: number | null = null;

      while (lines.length <= EXPORT_LIMIT) {
        const rows: any[] = await query().findMany({
          where: { $and: [whereFrom(filters), before ? { id: { $lt: before } } : {}] },
          orderBy: { id: 'desc' },
          limit: Math.min(EXPORT_BATCH, EXPORT_LIMIT + 1 - lines.length),
        });
        if (rows.length === 0) break;

        for (const row of rows) {
          lines.push(
            [
              new Date(row.createdAt).toISOString(),
              row.action,
              row.actorType,
              row.actorId,
              row.actorName,
              row.source,
              row.contentType,
              row.relatedDocumentId,
              row.locale,
              row.label,
              row.details,
            ]
              .map(csvCell)
              .join(',')
          );
        }
        before = rows.at(-1).id;
      }

      const count = lines.length - 1;
      return {
        filename: `activity-${new Date().toISOString().slice(0, 10)}.csv`,
        // Without the mark Excel reads the file in the wrong alphabet.
        body: `\ufeff${lines.join('\r\n')}\r\n`,
        count,
        truncated:
          count === EXPORT_LIMIT && (await query().count({ where: whereFrom(filters) })) > count,
      };
    },

    async prune(now = new Date()): Promise<number> {
      const { retentionDays } = strapi.config.get('plugin::rewind.activityLog') as ActivityConfig;
      if (retentionDays === false) return 0;

      const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
      let deleted = 0;
      for (;;) {
        const rows = await query().findMany({
          select: ['id'],
          where: { createdAt: { $lt: cutoff } },
          limit: DELETE_BATCH,
        });
        if (rows.length === 0) return deleted;
        await query().deleteMany({ where: { id: { $in: rows.map((row: any) => row.id) } } });
        deleted += rows.length;
      }
    },
  };
};

export default activity;
