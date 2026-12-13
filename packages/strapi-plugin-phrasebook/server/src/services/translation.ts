import { createHash } from 'node:crypto';

import { validateDocument } from '@qkix/better-blocks-core';
import type { Core } from '@strapi/strapi';
import { errors, setCreatorFields } from '@strapi/utils';

import { missingSetup, ProviderError, translateSegments } from '../providers';
import { assertSameMarkup, createEncoder, MarkupError, toPlainText } from '../text/markup';
import type { PhrasebookConfig, Segment } from '../types';
import { PLUGIN_ID } from '../uids';
import type documentService from './document';

type Data = Record<string, any>;

export interface Actor {
  userAbility: any;
  user: any;
}

export interface Job {
  uid: string;
  documentId: string;
  sourceLocale: string;
  targetLocale: string;
}

const isEmpty = (value: unknown): boolean =>
  value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length);

const translation = ({ strapi }: { strapi: Core.Strapi }) => {
  const config = (): PhrasebookConfig => strapi.config.get(`plugin::${PLUGIN_ID}`);
  const documents = (): ReturnType<typeof documentService> =>
    strapi.plugin(PLUGIN_ID).service('document');
  const checkerFor = (uid: string, { userAbility }: Actor) =>
    strapi
      .plugin('content-manager')
      .service('permission-checker')
      .create({ userAbility, model: uid });

  const read = (uid: string, documentId: string, locale: string): Promise<Data | null> =>
    strapi.documents(uid as never).findOne({
      documentId,
      locale,
      status: 'draft',
      populate: documents().populateFor(uid),
    } as never) as Promise<Data | null>;

  const localeCodes = async (): Promise<string[]> => {
    const locales = await strapi.plugin('i18n').service('locales').find();
    return locales.map((locale: Data) => locale.code);
  };

  /**
   * The source and target, as far as this person is allowed to see them.
   *
   * Asks the Content Manager's own permission checker, so a role limited to
   * some locales or some fields has the same limits here as in the edit view.
   */
  const load = async ({ uid, documentId, sourceLocale, targetLocale }: Job, actor: Actor) => {
    const codes = await localeCodes();
    if (
      !strapi.contentTypes[uid as never] ||
      !documents().isLocalized(uid) ||
      sourceLocale === targetLocale ||
      !codes.includes(sourceLocale) ||
      !codes.includes(targetLocale)
    ) {
      throw new errors.ValidationError('Choose a localized content type and two of its locales.');
    }

    const checker = checkerFor(uid, actor);
    const [raw, target] = await Promise.all([
      read(uid, documentId, sourceLocale),
      read(uid, documentId, targetLocale),
    ]);
    if (!raw) throw new errors.NotFoundError('There is nothing saved in the source language.');

    const refused = target
      ? checker.cannot.read(target) || checker.cannot.update(target)
      : checker.cannot.create({ locale: targetLocale });
    if (checker.cannot.read(raw) || refused) throw new errors.ForbiddenError();

    return { checker, source: (await checker.sanitizeOutput(raw)) as Data, target };
  };

  /** Runs the one walk over every localized field, in schema order. */
  const walk = (uid: string, source: Data, visit: (segment: Segment) => string): Data => {
    const { glossary, skipFields } = config();
    const encode = createEncoder(glossary);
    const skip = new Set(skipFields);
    let id = 0;

    return Object.fromEntries(
      documents()
        .localizedFields(uid)
        .filter((field) => field in source)
        .map((field) => [
          field,
          documents().translateField(
            uid,
            field,
            source[field],
            {
              encode,
              translate: (markup) => visit({ id: (id += 1), field, markup }),
            },
            skip
          ),
        ])
    );
  };

  const extract = (uid: string, source: Data): { segments: Segment[]; hash: string } => {
    const segments: Segment[] = [];
    walk(uid, source, (segment) => {
      segments.push(segment);
      return segment.markup;
    });
    return {
      segments,
      hash: createHash('sha256').update(JSON.stringify(segments)).digest('hex'),
    };
  };

  /** Which documents have a version a relation in the target locale can use. */
  const existsIn =
    (targetLocale: string) =>
    async (uid: string, documentIds: string[]): Promise<Set<string>> => {
      const rows = await strapi.db.query(uid).findMany({
        select: ['documentId'],
        where: {
          documentId: { $in: documentIds },
          ...(documents().isLocalized(uid) ? { locale: targetLocale } : {}),
        },
      });
      return new Set(rows.map((row: Data) => row.documentId));
    };

  /** What would be written: the picked fields, plus the rest for a new locale. */
  const buildInput = async (
    { uid, targetLocale }: Job,
    values: Data,
    fields: string[],
    isNew: boolean
  ): Promise<{ data: Data; dropped: string[] }> => {
    const data: Data = {};
    const dropped: string[] = [];

    for (const [field, value] of Object.entries(values)) {
      if (!isNew && !fields.includes(field)) continue;
      const input = await documents().toInput(uid, field, value, existsIn(targetLocale), dropped);
      if (input !== undefined) data[field] = input;
    }
    return { data, dropped };
  };

  return {
    /** What the panel needs to know before anyone presses anything. */
    async status(uid: string, documentId: string, actor: Actor) {
      if (!strapi.contentTypes[uid as never] || !documents().isLocalized(uid)) {
        return { localized: false, problem: null, locales: [] };
      }
      const checker = checkerFor(uid, actor);
      if (checker.cannot.read()) throw new errors.ForbiddenError();

      const locales = await strapi.plugin('i18n').service('locales').find();
      const rows = await strapi.db
        .query(uid)
        .findMany({ select: ['locale'], where: { documentId } });
      const existing = new Set(rows.map((row: Data) => row.locale));

      return {
        localized: true,
        problem: missingSetup(config()),
        locales: locales.map(({ code, name }: Data) => ({
          code,
          name,
          exists: existing.has(code),
          writable: existing.has(code)
            ? !checker.cannot.update({ locale: code })
            : !checker.cannot.create({ locale: code }),
        })),
      };
    },

    /** Translates, and writes nothing. */
    async preview(job: Job, actor: Actor) {
      const problem = missingSetup(config());
      if (problem) throw new errors.ApplicationError(problem);

      const { source, target } = await load(job, actor);
      const { segments, hash } = extract(job.uid, source);

      let translations: string[];
      try {
        translations = await translateSegments(config(), {
          segments: segments.map((segment) => segment.markup),
          sourceLocale: job.sourceLocale,
          targetLocale: job.targetLocale,
        });
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        const cause = error.cause instanceof Error ? ` ${error.cause.message}` : '';
        strapi.log.error(`[phrasebook] ${error.message}${cause}`);
        throw new errors.ApplicationError(error.message);
      }

      const fields = [...new Set(segments.map((segment) => segment.field))];
      const values = Object.fromEntries(
        documents()
          .localizedFields(job.uid)
          .filter((field) => field in source)
          .map((field) => [field, source[field]])
      );
      const { dropped } = await buildInput(job, values, fields, !target);

      return {
        hash,
        targetExists: Boolean(target),
        goesLive: !strapi.contentTypes[job.uid as never]?.options?.draftAndPublish,
        droppedRelations: dropped,
        fields: fields.map((name) => ({
          name,
          replaces: target !== null && !isEmpty(target[name]),
          segments: segments.flatMap((segment, index) =>
            segment.field === name
              ? [
                  {
                    id: segment.id,
                    source: toPlainText(segment.markup),
                    translation: toPlainText(translations[index]),
                    markup: translations[index],
                  },
                ]
              : []
          ),
        })),
      };
    },

    /**
     * Saves what was previewed, as a draft.
     *
     * The browser sends the translations back rather than paying for them
     * twice. They are checked again here, and only ever land in the places the
     * source has text - so what comes back cannot add a field or a link.
     */
    async apply(
      job: Job & { hash: string; fields: string[]; translations: Record<string, string> },
      actor: Actor
    ) {
      const { checker, source, target } = await load(job, actor);
      const { hash } = extract(job.uid, source);
      if (hash !== job.hash) {
        throw new errors.ApplicationError(
          'The original was changed after this translation was made. Translate it again.'
        );
      }

      let values: Data;
      try {
        values = walk(job.uid, source, ({ id, field, markup }) => {
          if (!job.fields.includes(field)) return markup;
          const translated = job.translations[id];
          if (typeof translated !== 'string') throw new MarkupError('a missing translation');
          assertSameMarkup(markup, translated);
          return translated;
        });
      } catch (error) {
        if (!(error instanceof MarkupError)) throw error;
        throw new errors.ValidationError(
          `The translation does not fit the original: ${error.message}.`
        );
      }

      for (const field of job.fields) {
        if (
          documents().isBetterBlocks(job.uid, field) &&
          validateDocument(source[field]).valid &&
          !validateDocument(values[field]).valid
        ) {
          throw new errors.ApplicationError(`The translated "${field}" is not a valid document.`);
        }
      }

      const { data, dropped } = await buildInput(job, values, job.fields, !target);
      const permitted = target
        ? await checker.sanitizeUpdateInput(target)(data)
        : await checker.sanitizeCreateInput(data);

      await strapi.documents(job.uid as never).update({
        documentId: job.documentId,
        locale: job.targetLocale,
        data: setCreatorFields({ user: actor.user, isEdition: Boolean(target) })(permitted),
      } as never);

      return { droppedRelations: dropped };
    },
  };
};

export default translation;
