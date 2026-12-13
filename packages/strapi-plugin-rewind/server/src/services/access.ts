import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import type { FieldChange } from './diff';
import type { RestorePreview } from './restore';
import { FIELDS_TO_IGNORE } from './serializer';
import type { RelationRef } from './serializer';
import { VERSION_UID } from './snapshot';

export type AccessAction = 'read' | 'update' | 'create';

/** What a permission is checked against: a document in one locale. */
export interface Target {
  contentType: string;
  relatedDocumentId: string;
  locale: string | null;
}

const UPLOAD_FILE = 'plugin::upload.file';

/**
 * What somebody may see and restore.
 *
 * A version is a copy of a document, so it is exactly as private as the
 * document. Every answer here comes from the Content Manager's own permission
 * checker, which means a role limited to some fields, some locales or its own
 * entries has the same limits in the history as in the edit view.
 */
const access = ({ strapi }: { strapi: Core.Strapi }) => {
  const checkerFor = (uid: string, userAbility: any) =>
    strapi
      .plugin('content-manager')
      .service('permission-checker')
      .create({ userAbility, model: uid });

  /**
   * The document as it stands, with whatever the role's conditions look at -
   * "is the creator" needs the creator.
   */
  const liveDocument = async (target: Target, checker: any): Promise<any> => {
    const uid = target.contentType;
    const query = await checker.sanitizedQuery.read({});
    const populateBuilder: any = strapi.plugin('content-manager').service('populate-builder');
    const populate = await populateBuilder(uid).populateFromQuery(query).build();

    return strapi.documents(uid as never).findOne({
      documentId: target.relatedDocumentId,
      ...(target.locale ? { locale: target.locale } : {}),
      status: 'draft',
      populate,
    } as never);
  };

  /**
   * The paths a role's field permissions are written in.
   *
   * A component is granted leaf by leaf ("seo.metaTitle"), so asking about
   * "seo" says no even to somebody who may see all of it.
   */
  const leafPaths = (attribute: any, path: string, seen: string[] = []): string[] => {
    const uid = attribute?.type === 'component' ? attribute.component : undefined;
    const component = uid && !seen.includes(uid) ? (strapi.components as any)[uid] : undefined;
    if (!component) return [path];

    return Object.entries(component.attributes)
      .filter(([name]) => name !== 'id')
      .flatMap(([name, nested]) => leafPaths(nested, `${path}.${name}`, [...seen, uid]));
  };

  /** The fields an editor sees, without the ones Strapi keeps for itself. */
  const fieldsOf = (uid: string): string[] =>
    Object.entries((strapi.getModel(uid as never) as any).attributes)
      .filter(
        ([name, attribute]: [string, any]) =>
          !FIELDS_TO_IGNORE.includes(name) && attribute.type !== 'password'
      )
      .map(([name]) => name);

  return {
    /**
     * Whether this action is allowed on the document a version belongs to.
     *
     * A document that is gone, or has no such locale any more, is stood in for
     * by its identity. A condition about its creator then fails, which is the
     * safe way round.
     */
    async check(target: Target, action: AccessAction, userAbility: any) {
      if (!strapi.contentTypes[target.contentType as never]) {
        return { allowed: false, exists: false, forbiddenFields: () => [] as string[] };
      }

      const checker = checkerFor(target.contentType, userAbility);
      const live = await liveDocument(target, checker);
      const entity = live ?? { documentId: target.relatedDocumentId, locale: target.locale };
      const attributes = (strapi.getModel(target.contentType as never) as any).attributes;

      return {
        allowed: !checker.cannot[action](entity),
        exists: Boolean(live),

        /**
         * Of these fields, the ones this action may not touch.
         *
         * A component counts as a whole: with only part of it allowed, it is
         * forbidden. Too strict beats showing half of something and letting it
         * pass for all of it. A field the model no longer has cannot have a
         * permission, so nobody is entitled to it.
         */
        forbiddenFields: (fields: string[]): string[] =>
          fields.filter((field) => {
            const attribute = attributes[field];
            if (!attribute || attribute.type === 'password') return true;
            return leafPaths(attribute, field).some((leaf) => checker.cannot[action](entity, leaf));
          }),
      };
    },

    /** The locales of a document whose history this person may read. */
    async readableLocales(
      contentType: string,
      relatedDocumentId: string,
      userAbility: any
    ): Promise<(string | null)[]> {
      const rows = await strapi.db.query(VERSION_UID).findMany({
        select: ['locale'],
        where: { contentType, relatedDocumentId },
      });
      const locales = [...new Set(rows.map((row: any) => row.locale ?? null))] as (string | null)[];

      const readable: (string | null)[] = [];
      for (const locale of locales) {
        const target = { contentType, relatedDocumentId, locale };
        if ((await this.check(target, 'read', userAbility)).allowed) readable.push(locale);
      }
      return readable;
    },

    /**
     * A version, if its document may be read.
     *
     * "Not yours" and "not there" get the same answer: ids are sequential, and
     * telling them apart would let somebody count another team's edits.
     */
    async readableVersion(id: number, userAbility: any) {
      const version = Number.isInteger(id)
        ? await strapi.db.query(VERSION_UID).findOne({ where: { id } })
        : null;
      const read = version && (await this.check(version as Target, 'read', userAbility));
      if (!read?.allowed) throw new errors.NotFoundError(`There is no version ${id} you can read.`);
      return { version, read };
    },

    /** The label is the entry's title, so it is hidden along with any field. */
    async withoutPrivateTitles(rows: any[], userAbility: any): Promise<any[]> {
      const shown = new Map<string | null, boolean>();
      for (const row of rows) {
        if (shown.has(row.locale)) continue;
        const read = await this.check(row, 'read', userAbility);
        shown.set(row.locale, read.forbiddenFields(fieldsOf(row.contentType)).length === 0);
      }
      return rows.map((row) => (shown.get(row.locale) ? row : { ...row, label: null }));
    },

    /**
     * The fields a restore would write, or a refusal.
     *
     * All or nothing. Leaving out the fields somebody may not edit would
     * produce a document that never existed, and call it restored.
     */
    async restorableFields(version: any, preview: RestorePreview, userAbility: any) {
      const update = await this.check(version, 'update', userAbility);
      const allowed = update.exists
        ? update.allowed
        : (await this.check(version, 'create', userAbility)).allowed;
      if (!allowed) throw new errors.ForbiddenError('You may not edit this document.');

      const skipped = [...preview.unsupportedFields, ...preview.fieldsDropped];
      const relations = Object.keys(version.relations ?? {}).filter(
        (name) => !skipped.includes(name)
      );
      const fields = [...new Set([...preview.fieldsToRestore, ...relations])];
      const forbidden = update.forbiddenFields(fields);
      if (forbidden.length > 0) {
        throw new errors.ForbiddenError(
          `This version contains fields you may not edit: ${forbidden.join(', ')}.`
        );
      }
      return fields;
    },

    /** The changes somebody may see, out of a whole diff. */
    visibleChanges(
      changes: FieldChange[],
      read: { forbiddenFields: (fields: string[]) => string[] },
      userAbility: any
    ): FieldChange[] {
      const forbidden = read.forbiddenFields(changes.map((change) => change.field));
      return changes
        .filter((change) => !forbidden.includes(change.field))
        .map((change) => ({
          ...change,
          ...(change.linked && { linked: this.withoutPrivateLabels(change.linked, userAbility) }),
          ...(change.unlinked && {
            unlinked: this.withoutPrivateLabels(change.unlinked, userAbility),
          }),
        }));
    },

    /** A related entry is named only to somebody who may open its type. */
    withoutPrivateLabels(refs: RelationRef[], userAbility: any): RelationRef[] {
      return refs.map((ref) => {
        const readable =
          ref.targetUid === UPLOAD_FILE
            ? userAbility.can('plugin::upload.read')
            : Boolean(strapi.contentTypes[ref.targetUid as never]) &&
              !checkerFor(ref.targetUid, userAbility).cannot.read();
        return readable ? ref : { ...ref, label: undefined };
      });
    },
  };
};

export default access;
