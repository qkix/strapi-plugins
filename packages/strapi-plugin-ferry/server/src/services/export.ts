import type { Core } from '@strapi/strapi';

import { encode } from './csv';
import { buildPopulate } from './populate';
import { makeSerialiser } from './serialise';
import type { Archive, ExportOptions, ExportedDocument, Plan } from '../types';

export interface ExportResult {
  filename: string;
  mime: string;
  body: string;
  count: number;
  /** Things left out, said plainly rather than discovered later. */
  warnings: string[];
}

/**
 * What a read is held to when it is made for somebody in particular.
 *
 * The export itself does not know who is asking. Whoever calls it for a person
 * says here what that person may see, in the terms Strapi's own permission
 * checker gives: more filters, and a function that strips a document.
 */
export interface Reader {
  /** Added to the populate, for what `sanitize` needs to look at. */
  populate?: Record<string, unknown>;
  /** A document as Strapi returned it, without what the reader may not see. */
  sanitize?: (raw: any) => Promise<any>;
  /** Whether a field is the reader's to see, for the columns of a spreadsheet. */
  readable?: (name: string) => boolean;
}

export interface ReadResult {
  options: ExportOptions;
  plan: Plan;
  /** The most documents this read was allowed to return. */
  limit: number;
  documents: ExportedDocument[];
}

export const DEFAULTS: Omit<ExportOptions, 'uid'> = {
  format: 'json',
  status: 'draft',
  relations: true,
  media: true,
};

/** `api::article.article` -> `article`, for a filename a person can read. */
const shortName = (uid: string): string => uid.split('.').pop() ?? uid;

/**
 * The columns a spreadsheet gets.
 *
 * Scalars and relation keys, and nothing else. A component is a tree, and a
 * tree in a spreadsheet cell is a JSON blob that no one can edit and that
 * defeats the reason for choosing CSV. Rather than pretend, the export names
 * what it left behind and points at the JSON format, which carries everything.
 */
const csvColumns = (plan: Plan, options: ExportOptions): string[] => [
  'documentId',
  ...(plan.localized ? ['locale'] : []),
  ...plan.scalars.map((field) => field.name),
  ...(options.relations ? plan.relations.map((relation) => relation.name) : []),
];

const flatten = (
  document: ExportedDocument,
  columns: string[],
  relations: Set<string>
): Record<string, unknown> => {
  const row: Record<string, unknown> = {};

  for (const column of columns) {
    const value = document[column];
    // A to-many relation is a list of keys; a cell holds one string, and the
    // parser puts it back by splitting on the same comma. Quoting is the CSV
    // encoder's problem, not this one's.
    //
    // Only a relation. A Blocks field or a `json` field holding a list is an
    // array too, and joining that writes `[object Object]` - which the import
    // then reads back over the real content. Those go to the encoder whole,
    // and it writes them as JSON.
    row[column] = relations.has(column) && Array.isArray(value) ? value.join(',') : value;
  }

  return row;
};

const exportService = ({ strapi }: { strapi: Core.Strapi }) => {
  const serialiser = makeSerialiser(strapi);
  const schema = () => strapi.plugin('ferry').service('schema');

  const self = {
    /** The query an export runs, without what only a read needs. */
    where(opts: ExportOptions, plan: Plan): Record<string, unknown> {
      const query: Record<string, unknown> = {};

      // `status` is meaningless on a content type without draft and publish,
      // and passing it anyway is the sort of thing that works until a Strapi
      // minor decides to validate it.
      if (plan.draftAndPublish) query.status = opts.status;
      if (opts.locale) query.locale = opts.locale;

      // Side by side rather than merged: what a role is held to arrives as a
      // filter too, and nothing a caller asks for may take its place.
      const filters = [
        ...(Object.keys(opts.filters ?? {}).length > 0 ? [opts.filters] : []),
        ...(opts.documentIds?.length ? [{ documentId: { $in: opts.documentIds } }] : []),
      ];
      if (filters.length > 0) query.filters = { $and: filters };

      return query;
    },

    /** How many documents match, whatever the limit. */
    async count(options: ExportOptions): Promise<number> {
      const opts = { ...DEFAULTS, ...options };
      const plan: Plan = schema().plan(opts.uid);
      const query = self.where(opts, plan);

      if (plan.kind === 'singleType') return (await self.readSingle(opts.uid, query)).length;
      return strapi.documents(opts.uid as any).count(query as any);
    },

    /** Everything of one content type that matches, as plain data. */
    async read(options: ExportOptions, reader: Reader = {}): Promise<ReadResult> {
      const opts = { ...DEFAULTS, ...options };

      if (!schema().allowed(opts.uid)) {
        throw new Error(`[ferry] ${opts.uid} is not available for transfer.`);
      }

      const plan: Plan = schema().plan(opts.uid);

      const maxExport = Number(strapi.plugin('ferry').config('maxExport')) || 10_000;

      const populate = {
        ...buildPopulate(strapi, plan, { relations: opts.relations, media: opts.media }),
        ...reader.populate,
      };

      const query: Record<string, unknown> = { ...self.where(opts, plan), populate };
      if (opts.sort) query.sort = opts.sort;
      if (opts.start) query.start = opts.start;

      // The whole result is held in memory to be written as one file, so the
      // cap is a statement of what this can actually do rather than a policy.
      // Silently returning the first page instead would be worse: a truncated
      // export looks exactly like a complete one.
      const limit = Math.min(opts.limit ?? maxExport, maxExport);
      query.limit = limit;

      const found =
        plan.kind === 'singleType'
          ? await self.readSingle(opts.uid, query)
          : await strapi.documents(opts.uid as any).findMany(query as any);

      const { sanitize } = reader;
      const documents = sanitize
        ? await Promise.all(found.map((raw: any) => sanitize(raw)))
        : found;

      const serialised = documents.map((raw: any) =>
        serialiser.document(raw, plan, { relations: opts.relations, media: opts.media })
      );

      // Sorted by the one key that is the same in every environment, so two
      // exports of the same content are the same bytes and a diff means a real
      // change. An explicit sort is the user overriding that on purpose.
      if (!opts.sort) {
        serialised.sort((a: ExportedDocument, b: ExportedDocument) =>
          a.documentId.localeCompare(b.documentId)
        );
      }

      return { options: opts, plan, limit, documents: serialised };
    },

    /** What a file of this content type leaves behind, said before anybody finds out. */
    notes(plan: Plan, opts: ExportOptions): string[] {
      const warnings: string[] = [];

      if (plan.media.length > 0 && opts.media) {
        warnings.push(
          `Media fields (${plan.media.map((f) => f.name).join(', ')}) travel as a reference, not as the file. The import reconnects them when the same upload already exists.`
        );
      }

      if (opts.format === 'csv') {
        const dropped = [
          ...plan.components.map((c) => c.name),
          ...plan.dynamicZones.map((z) => z.name),
          ...(opts.media ? plan.media.map((m) => m.name) : []),
        ];

        if (dropped.length > 0) {
          warnings.push(
            `CSV carries flat fields only, so ${dropped.join(', ')} ${dropped.length === 1 ? 'is' : 'are'} not in this file. Export as JSON to keep them.`
          );
        }
      }

      return warnings;
    },

    /** The documents as a spreadsheet. */
    csv(
      plan: Plan,
      opts: ExportOptions,
      documents: ExportedDocument[],
      allowed: (name: string) => boolean = () => true
    ): string {
      const fixed = ['documentId', 'locale'];
      const columns = csvColumns(plan, opts).filter(
        (column) => fixed.includes(column) || allowed(column)
      );
      const relations = new Set(plan.relations.map((relation) => relation.name));

      return encode(
        documents.map((document) => flatten(document, columns, relations)),
        columns
      );
    },

    /** Everything of one content type that matches, as a file. */
    async run(options: ExportOptions, reader: Reader = {}): Promise<ExportResult> {
      const {
        options: opts,
        plan,
        limit,
        documents: serialised,
      } = await self.read(options, reader);
      const warnings: string[] = [];

      if (serialised.length >= limit) {
        warnings.push(
          `Stopped at ${limit} documents, which is this environment's export limit. There may be more - narrow the export with filters, or raise \`maxExport\` in the plugin config.`
        );
      }

      warnings.push(...self.notes(plan, opts));

      if (opts.format === 'csv') {
        return {
          filename: `${shortName(opts.uid)}.csv`,
          mime: 'text/csv; charset=utf-8',
          body: self.csv(plan, opts, serialised, reader.readable),
          count: serialised.length,
          warnings,
        };
      }

      const archive: Archive = {
        ferry: 1,
        contentType: opts.uid,
        status: opts.status,
        ...(opts.locale ? { locale: opts.locale } : {}),
        count: serialised.length,
        documents: serialised,
      };

      return {
        filename: `${shortName(opts.uid)}.json`,
        mime: 'application/json',
        body: `${JSON.stringify(archive, null, 2)}\n`,
        count: serialised.length,
        warnings,
      };
    },

    /**
     * A single type is one document, or none at all before anyone has saved it.
     * The document service still answers `findFirst`, so the only difference
     * from a collection is the shape of the answer.
     */
    async readSingle(uid: string, query: Record<string, unknown>): Promise<any[]> {
      const document = await strapi.documents(uid as any).findFirst(query as any);
      return document ? [document] : [];
    },
  };

  return self;
};

export default exportService;
