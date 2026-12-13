import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

import type { ExportOptions, ImportOptions, Plan } from '../types';
import { PLUGIN_ID } from '../uids';
import type { Reader } from './export';
import type { Entry, Verdict, Writer } from './import';
import type schemaService from './schema';

/** What a role's conditions look at: "is the creator" needs the creator. */
const CREATOR = {
  createdBy: { fields: ['id'], populate: { roles: { fields: ['id'] } } },
  updatedBy: { fields: ['id'] },
};

/** Who somebody is, and not how to reach them. */
const PERSON = ['id', 'firstname', 'lastname', 'username'];

const isCreator = (key: string): boolean => key === 'createdBy' || key === 'updatedBy';

const asksOnlyWho = (value: any): boolean =>
  Boolean(value) &&
  typeof value === 'object' &&
  Object.keys(value).every((key) => PERSON.includes(key));

/**
 * A filter without the parts about who made a document.
 *
 * Strapi's list view filters by them, but its validator knows them only as
 * fields nobody was granted, and refuses. Anything else asked about a person,
 * such as an email address, is left in and refused with the rest.
 */
const withoutCreators = (value: any): any => {
  if (Array.isArray(value)) {
    const items = value.map(withoutCreators).filter((item) => item !== undefined);
    return items.length === 0 && value.length > 0 ? undefined : items;
  }
  if (!value || typeof value !== 'object' || value instanceof Date) return value;

  const entries = Object.entries(value)
    .filter(([key, item]) => !(isCreator(key) && asksOnlyWho(item)))
    .map(([key, item]) => [key, withoutCreators(item)] as const)
    .filter(([, item]) => item !== undefined);
  return entries.length === 0 && Object.keys(value).length > 0
    ? undefined
    : Object.fromEntries(entries);
};

/** The same for a sort, which is written `createdBy.firstname:ASC`. */
const sortsByCreator = (sort: unknown): boolean => {
  const [, key, field] = /^(\w+)\.(\w+)(?::\w+)?$/.exec(String(sort)) ?? [];
  return isCreator(key) && PERSON.includes(field);
};

const namesOf = (plan: Plan): string[] =>
  [...plan.scalars, ...plan.relations, ...plan.components, ...plan.dynamicZones, ...plan.media].map(
    (field) => field.name
  );

/**
 * What somebody may take out and put in.
 *
 * Ferry's own permissions say who may use it. They say nothing about which
 * content, so every answer about content comes from the Content Manager's
 * permission checker: a role limited to some content types, some fields, some
 * locales or its own entries has the same limits here as in the edit view.
 */
const access = ({ strapi }: { strapi: Core.Strapi }) => {
  const schema = (): ReturnType<typeof schemaService> => strapi.plugin(PLUGIN_ID).service('schema');

  const checkerFor = (uid: string, userAbility: any) =>
    strapi
      .plugin('content-manager')
      .service('permission-checker')
      .create({ userAbility, model: uid });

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

  const self = {
    defaultLocale: async (): Promise<string | undefined> =>
      (await strapi.plugin('i18n')?.service('locales')?.getDefaultLocale?.()) ?? undefined,

    canExport: (uid: string, userAbility: any): boolean =>
      !checkerFor(uid, userAbility).cannot.read(),

    canImport(uid: string, userAbility: any): boolean {
      const checker = checkerFor(uid, userAbility);
      return !checker.cannot.create() || !checker.cannot.update();
    },

    /** Whether any of a field is this person's to read. */
    readable(uid: string, userAbility: any): (name: string) => boolean {
      const checker = checkerFor(uid, userAbility);
      const attributes: Record<string, unknown> = schema().model(uid)?.attributes ?? {};
      return (name) =>
        leafPaths(attributes[name], name).some((leaf) => !checker.cannot.read(undefined, leaf));
    },

    /** The fields of a content type, without the ones this person may not read. */
    visiblePlan(uid: string, userAbility: any): Plan {
      const plan = schema().plan(uid);
      const readable = self.readable(uid, userAbility);
      const keep = <T extends { name: string }>(fields: T[]): T[] =>
        fields.filter((field) => readable(field.name));

      return {
        ...plan,
        scalars: keep(plan.scalars),
        relations: keep(plan.relations),
        components: keep(plan.components),
        dynamicZones: keep(plan.dynamicZones),
        media: keep(plan.media),
      };
    },

    /**
     * An export, narrowed to what this person may read.
     *
     * The same answer for a type that is excluded, missing or not theirs: which
     * of the three it is, is not their business.
     */
    async forReading<T extends ExportOptions>(
      options: T,
      userAbility: any
    ): Promise<{ options: T; reader: Reader; hiddenFields: string[] }> {
      const { uid } = options;
      const known = schema().allowed(uid) && schema().model(uid);
      if (!known || !self.canExport(uid, userAbility)) {
        throw new errors.ForbiddenError(`There is no content type ${uid} you can export.`);
      }

      // Refuses a filter or a sort on a field this person may not read, then
      // adds the conditions of their role: their own entries, their locales.
      const checker = checkerFor(uid, userAbility);
      const asked = {
        ...(options.filters ? { filters: options.filters } : {}),
        ...(options.sort ? { sort: options.sort } : {}),
      };
      const filters = withoutCreators(options.filters);
      await checker.validateQuery({
        ...(filters ? { filters } : {}),
        ...(options.sort && !sortsByCreator(options.sort) ? { sort: options.sort } : {}),
      });
      const permitted = await checker.sanitizedQuery.read(asked);

      const plan = schema().plan(uid);
      const readable = self.readable(uid, userAbility);

      return {
        options: {
          ...options,
          filters: permitted.filters,
          sort: permitted.sort,
        },
        reader: {
          populate: CREATOR,
          sanitize: (raw) => checker.sanitizeOutput(raw),
          readable,
        },
        hiddenFields: namesOf(plan).filter((name) => !readable(name)),
      };
    },

    /**
     * Who is importing, as something the importer can ask row by row.
     *
     * A row is checked the way the edit view checks a save: creating, updating
     * and publishing are separate rights, and each looks at the document itself
     * when a role has conditions.
     */
    async forWriting(
      options: Pick<ImportOptions, 'uid' | 'locale'>,
      user: any,
      userAbility: any
    ): Promise<Writer> {
      const { uid } = options;
      const known = schema().allowed(uid) && schema().model(uid);
      if (!known || !self.canImport(uid, userAbility)) {
        throw new errors.ForbiddenError(`There is no content type ${uid} you can import into.`);
      }

      const checker = checkerFor(uid, userAbility);
      const plan = schema().plan(uid);
      const attributes: Record<string, any> = schema().model(uid)?.attributes ?? {};
      // `documentId` is the identity of a row and not a field anybody is granted.
      const managed = new Set([
        'documentId',
        ...plan.skipped
          .filter((field) => field.reason === 'managed by Strapi')
          .map(({ name }) => name),
      ]);
      const locale = plan.localized ? (options.locale ?? (await self.defaultLocale())) : undefined;

      /** The document a row is about to change, with what the conditions look at. */
      const live = async (entry: Entry): Promise<any> => {
        const { populate } = await checker.sanitizedQuery.update({});
        const query = {
          ...(locale ? { locale } : {}),
          ...(plan.draftAndPublish ? { status: 'draft' } : {}),
          populate: { ...(typeof populate === 'object' ? populate : {}), ...CREATOR },
        };
        const documents = strapi.documents(uid as any);
        return plan.kind === 'singleType'
          ? documents.findFirst(query as any)
          : documents.findOne({ documentId: entry.documentId, ...query } as any);
      };

      return {
        async judge(entry: Entry, outcome: 'create' | 'update', publish: boolean) {
          // A new document is judged as this person's own, which it will be.
          const document =
            outcome === 'update'
              ? await live(entry)
              : { ...entry.data, ...(locale ? { locale } : {}), createdBy: user, updatedBy: user };

          const refuse = (what: string): Verdict => ({
            refusal: `You may not ${what}${locale ? ` in ${locale}` : ''}.`,
            data: {},
            withheld: [],
          });
          if (!document || checker.cannot[outcome](document)) {
            return refuse(
              outcome === 'update' ? 'change this document' : 'create documents of this type'
            );
          }
          if (publish && checker.cannot.publish(document)) return refuse('publish this document');

          const data: Record<string, unknown> = {};
          const withheld: string[] = [];
          for (const [name, value] of Object.entries(entry.data)) {
            // Who made a document and when is for Strapi to say, not for a file.
            if (managed.has(name)) continue;

            // A component is replaced as a whole, so with only part of it
            // allowed none of it is written: the rest would be wiped.
            const attribute = attributes[name];
            const allowed =
              !attribute ||
              leafPaths(attribute, name).every((leaf) => !checker.cannot[outcome](document, leaf));
            if (allowed) data[name] = value;
            else withheld.push(name);
          }
          return { data, withheld };
        },

        stamp: (outcome) => ({
          updatedBy: user.id,
          ...(outcome === 'create' ? { createdBy: user.id } : {}),
        }),
      };
    },
  };

  return self;
};

export default access;
