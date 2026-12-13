import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import type accessService from '../services/access';
import type restoreService from '../services/restore';
import type { RelationRef } from '../services/serializer';
import { VERSION_UID } from '../services/snapshot';

/**
 * The list endpoint never returns `data`.
 *
 * A single document with a rich-text body runs to 100+ KB, and the panel asks
 * for ten versions at a time - sending the content of each just to render a row
 * of timestamps would make opening the panel slower than opening the document.
 * `data` comes down one version at a time, when something is actually shown.
 */
const LIST_FIELDS = [
  'id',
  'contentType',
  'relatedDocumentId',
  'locale',
  'status',
  'label',
  'origin',
  'userId',
  'pinned',
  'contentHash',
  'createdAt',
];

const omitKeys = (source: Record<string, unknown> | null, keys: string[]) =>
  Object.fromEntries(Object.entries(source ?? {}).filter(([key]) => !keys.includes(key)));

const accessTo = (strapi: Core.Strapi): ReturnType<typeof accessService> =>
  strapi.plugin('rewind').service('access');

const restorer = (strapi: Core.Strapi): ReturnType<typeof restoreService> =>
  strapi.plugin('rewind').service('restore');

const version = ({ strapi }: { strapi: Core.Strapi }) => ({
  async find(ctx: any) {
    const { contentType, documentId, locale, page = 1, pageSize = 10 } = ctx.query;

    if (!contentType || !documentId) {
      return ctx.badRequest('contentType and documentId are required.');
    }

    const { userAbility } = ctx.state;
    const readable = await accessTo(strapi).readableLocales(contentType, documentId, userAbility);
    const locales = locale ? readable.filter((code) => code === locale) : readable;

    const where: Record<string, unknown> = {
      contentType,
      relatedDocumentId: documentId,
      // An empty $or would mean "anything", and here it has to mean "nothing".
      ...(locales.length ? { $or: locales.map((code) => ({ locale: code })) } : { id: -1 }),
    };

    const limit = Math.min(Number(pageSize) || 10, 100);
    const offset = (Math.max(Number(page) || 1, 1) - 1) * limit;

    const [rows, total] = await Promise.all([
      strapi.db.query(VERSION_UID).findMany({
        select: LIST_FIELDS,
        where,
        orderBy: { createdAt: 'desc' },
        limit,
        offset,
      }),
      strapi.db.query(VERSION_UID).count({ where }),
    ]);

    ctx.body = {
      data: await withUserNames(
        strapi,
        await accessTo(strapi).withoutPrivateTitles(rows, userAbility)
      ),
      meta: { page: Number(page) || 1, pageSize: limit, total },
    };
  },

  async findOne(ctx: any) {
    const { userAbility } = ctx.state;
    const { version: row, read } = await accessTo(strapi).readableVersion(
      Number(ctx.params.id),
      userAbility
    );
    const forbidden = read.forbiddenFields([
      ...Object.keys(row.data ?? {}),
      ...Object.keys(row.relations ?? {}),
    ]);
    const [titled] = await accessTo(strapi).withoutPrivateTitles([row], userAbility);

    const visible = {
      ...titled,
      data: omitKeys(row.data, forbidden),
      relations: Object.fromEntries(
        Object.entries(omitKeys(row.relations, forbidden)).map(([name, refs]) => [
          name,
          accessTo(strapi).withoutPrivateLabels(refs as RelationRef[], userAbility),
        ])
      ),
    };
    ctx.body = { data: (await withUserNames(strapi, [visible]))[0] };
  },

  async diff(ctx: any) {
    const { against } = ctx.query;

    // Reported as what it is, rather than reaching the service and coming back
    // as "No version with id NaN".
    if (against !== undefined && !Number.isInteger(Number(against))) {
      return ctx.badRequest('against must be a version id.');
    }

    const { userAbility } = ctx.state;
    const { read } = await accessTo(strapi).readableVersion(Number(ctx.params.id), userAbility);
    if (against) await accessTo(strapi).readableVersion(Number(against), userAbility);

    try {
      const result = await strapi
        .plugin('rewind')
        .service('diff')
        .between(Number(ctx.params.id), against ? Number(against) : undefined);
      ctx.body = {
        data: {
          ...result,
          changes: accessTo(strapi).visibleChanges(result.changes, read, userAbility),
        },
      };
    } catch (error) {
      return ctx.badRequest(
        error instanceof Error ? error.message : 'Could not compare these versions.'
      );
    }
  },

  /** Asked for before a restore, so it is refused to whoever may not do one. */
  async preview(ctx: any) {
    const { version: row } = await accessTo(strapi).readableVersion(
      Number(ctx.params.id),
      ctx.state.userAbility
    );
    try {
      const preview = await restorer(strapi).preview(row.id);
      await accessTo(strapi).restorableFields(row, preview, ctx.state.userAbility);
      ctx.body = { data: preview };
    } catch (error) {
      // Thrown on, Strapi would answer "Forbidden" and drop the reason.
      if (error instanceof errors.ForbiddenError) return ctx.forbidden(error.message);
      return ctx.badRequest(error instanceof Error ? error.message : 'Preview failed.');
    }
  },

  /**
   * `pinned` is read from the body rather than inferred as a toggle, so that two
   * editors with the panel open cannot flip the same version past each other:
   * each request states the state it wants, and the last one wins visibly.
   */
  async pin(ctx: any) {
    const { pinned } = ctx.request.body ?? {};

    if (typeof pinned !== 'boolean') {
      return ctx.badRequest('pinned must be true or false.');
    }

    const { userAbility } = ctx.state;
    const { version: row } = await accessTo(strapi).readableVersion(
      Number(ctx.params.id),
      userAbility
    );
    if (!(await accessTo(strapi).check(row, 'update', userAbility)).allowed) {
      throw new errors.ForbiddenError('You may not edit this document.');
    }

    try {
      ctx.body = {
        data: await strapi.plugin('rewind').service('pin').set(Number(ctx.params.id), pinned),
      };
    } catch (error) {
      return ctx.notFound(error instanceof Error ? error.message : 'No such version.');
    }
  },

  async restore(ctx: any) {
    const { version: row } = await accessTo(strapi).readableVersion(
      Number(ctx.params.id),
      ctx.state.userAbility
    );
    try {
      const preview = await restorer(strapi).preview(row.id);
      await accessTo(strapi).restorableFields(row, preview, ctx.state.userAbility);
      ctx.body = { data: await restorer(strapi).apply(row.id, ctx.state.user?.id ?? null) };
    } catch (error) {
      if (error instanceof errors.ForbiddenError) return ctx.forbidden(error.message);
      return ctx.badRequest(error instanceof Error ? error.message : 'Restore failed.');
    }
  },
});

/**
 * Resolves author names in one query per request rather than one per row.
 *
 * `userId` is a plain integer rather than a relation, precisely so that deleting
 * an admin account cannot delete or orphan the history they made - which means
 * the name has to be looked up here, and may legitimately be missing.
 */
const withUserNames = async (strapi: Core.Strapi, rows: any[]) => {
  const ids = [...new Set(rows.map((row) => row.userId).filter(Boolean))];
  if (ids.length === 0) return rows.map((row) => ({ ...row, user: null }));

  const users = await strapi.db
    .query('admin::user')
    .findMany({ select: ['id', 'firstname', 'lastname', 'email'], where: { id: ids } });

  const byId = new Map(users.map((user: any) => [user.id, user]));

  return rows.map((row) => {
    const user = byId.get(row.userId);
    return {
      ...row,
      user: user
        ? {
            id: user.id,
            name: [user.firstname, user.lastname].filter(Boolean).join(' ') || user.email,
          }
        : null,
    };
  });
};

export default version;
