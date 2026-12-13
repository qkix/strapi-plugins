import { errors } from '@strapi/utils';
import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from '../uids';
import type { Assignment } from '../types';

/** What a role's conditions look at: "is the creator" needs the creator. */
const CREATOR = {
  createdBy: { fields: ['id'], populate: { roles: { fields: ['id'] } } },
  updatedBy: { fields: ['id'] },
};

/** Every id becomes a bind parameter, and databases have a limit on those. */
const CHUNK = 500;

/**
 * Whose document it is.
 *
 * Greenlight's own permissions say who takes part in reviews. They say nothing
 * about which documents, and a review gives away a title, a stage and what
 * people wrote about it. So every answer about a document comes from the
 * Content Manager's permission checker: what somebody cannot open there has no
 * review for them here.
 */
const access = ({ strapi }: { strapi: Core.Strapi }) => {
  const checkerFor = (uid: string, userAbility: any) =>
    strapi
      .plugin('content-manager')
      .service('permission-checker')
      .create({ userAbility, model: uid });

  const gate = () => strapi.plugin(PLUGIN_ID).service('gate');

  /** The locale a question is about. Null for a type without locales. */
  const localeOf = async (uid: string, locale?: string | null): Promise<string | null> =>
    gate().isLocalized(uid) ? locale || (await gate().defaultLocale()) : null;

  const self = {
    /**
     * One document in one locale, and what this person may do with it.
     *
     * A document that is not there is stood in for by its identity. A condition
     * about its creator then fails, which is the safe way round.
     */
    async open(uid: string, documentId: string, locale: string | null, userAbility: any) {
      if (!strapi.contentTypes[uid as never]) {
        return { exists: false, readable: false, editable: false, locale: null };
      }

      const checker = checkerFor(uid, userAbility);
      const inLocale = await localeOf(uid, locale);
      const document = await strapi.documents(uid as never).findOne({
        documentId,
        ...(inLocale ? { locale: inLocale } : {}),
        status: 'draft',
        populate: CREATOR,
      } as never);
      const subject = document ?? { documentId, ...(inLocale ? { locale: inLocale } : {}) };

      return {
        exists: Boolean(document),
        readable: !checker.cannot.read(subject),
        editable: !checker.cannot.update(subject),
        locale: inLocale,
      };
    },

    /** Whether any document of this type could be this person's to read. */
    mayReadType: (uid: string, userAbility: any): boolean =>
      Boolean(strapi.contentTypes[uid as never]) && !checkerFor(uid, userAbility).cannot.read(),

    /**
     * Throws unless the document is there and may be read.
     *
     * "Not yours" and "not there" get the same answer, so that nobody can find
     * out which documents exist by asking about their review.
     */
    async assertReadable(
      uid: string,
      documentId: string,
      locale: string | null,
      userAbility: any
    ): Promise<void> {
      const { exists, readable } = await self.open(uid, documentId, locale, userAbility);
      if (!exists || !readable) {
        throw new errors.NotFoundError(`There is no document ${documentId} you can read.`);
      }
    },

    /** Which of these documents may be read, asked of the database at once. */
    async readableIds(
      uid: string,
      documentIds: string[],
      locale: string | null,
      userAbility: any
    ): Promise<Set<string>> {
      const readable = new Set<string>();
      if (documentIds.length === 0 || !self.mayReadType(uid, userAbility)) return readable;

      const { filters } = await checkerFor(uid, userAbility).sanitizedQuery.read({});
      const inLocale = await localeOf(uid, locale);

      for (let start = 0; start < documentIds.length; start += CHUNK) {
        const some = documentIds.slice(start, start + CHUNK);
        const documents = (await strapi.documents(uid as never).findMany({
          fields: ['documentId'],
          filters: { $and: [...(filters ? [filters] : []), { documentId: { $in: some } }] },
          ...(inLocale ? { locale: inLocale } : {}),
          status: 'draft',
          limit: some.length,
        } as never)) as Array<{ documentId: string }>;
        documents.forEach((document) => readable.add(document.documentId));
      }
      return readable;
    },

    /** The assignments whose documents may be read, in the order they came. */
    async readableRows<
      T extends Pick<Assignment, 'contentTypeUid' | 'relatedDocumentId' | 'locale'>,
    >(rows: T[], userAbility: any): Promise<T[]> {
      const groups = new Map<string, T[]>();
      for (const row of rows) {
        const key = `${row.contentTypeUid} ${row.locale ?? ''}`;
        groups.set(key, [...(groups.get(key) ?? []), row]);
      }

      const readable = new Set<T>();
      for (const group of groups.values()) {
        const [{ contentTypeUid, locale }] = group;
        const ids = await self.readableIds(
          contentTypeUid,
          [...new Set(group.map((row) => row.relatedDocumentId))],
          locale,
          userAbility
        );
        group.filter((row) => ids.has(row.relatedDocumentId)).forEach((row) => readable.add(row));
      }
      return rows.filter((row) => readable.has(row));
    },

    /** A title is a field like any other, and a role may not be allowed to see it. */
    async mayReadTitle(uid: string, userAbility: any): Promise<boolean> {
      const mainField = await gate().mainFieldOf(uid);
      return !mainField || !checkerFor(uid, userAbility).cannot.read(undefined, mainField);
    },
  };

  return self;
};

export default access;
