import type { Core } from '@strapi/strapi';

import { errors } from '@strapi/utils';

import { AddressError, hashOf, readRequest, readSource, readTarget } from '../address';
import { circleFrom, follow } from '../chain';
import type { Step } from '../chain';
import { readCsv, writeCsv } from '../csv';
import type { LineError } from '../csv';
import type { Origin, Redirect, RedirectInput } from '../types';
import { REDIRECT_UID } from '../uids';

const BATCH = 200;
export const IMPORT_LIMIT = 10_000;

export interface Filters {
  search?: string;
  origin?: Origin;
  enabled?: boolean;
}

/** What an entry's addresses were, and what they are now, by locale. */
export interface Move {
  before: Map<string, string>;
  after: Map<string, string>;
}

const circleMessage = (circle: string[]) =>
  `This would go round in circles: ${circle.map(readable).join(' → ')}.`;

/** Letters outside ASCII as people write them. Every other escape stays, as it may matter. */
export const readable = (address: string): string =>
  address.replace(/(?:%[89A-F][0-9A-F])+/g, (escapes) => {
    try {
      return decodeURIComponent(escapes);
    } catch {
      return escapes;
    }
  });

const redirects = ({ strapi }: { strapi: Core.Strapi }) => {
  const query = () => strapi.db.query(REDIRECT_UID);

  const findActive = async (source: string): Promise<Redirect | undefined> =>
    (await query().findOne({ where: { sourceHash: hashOf(source), enabled: true } })) ?? undefined;

  /** In order, and nothing lost or read twice when rows change meanwhile. */
  const readAll = async (where: object = {}): Promise<Redirect[]> => {
    const all: Redirect[] = [];
    for (;;) {
      const rows: Redirect[] = await query().findMany({
        where: { $and: [where, { id: { $gt: all.at(-1)?.id ?? 0 } }] } as any,
        orderBy: { id: 'asc' },
        limit: 1000,
      });
      all.push(...rows);
      if (rows.length < 1000) return all;
    }
  };

  const present = async (row: Redirect) => {
    const end = row.enabled ? await follow(row, findActive) : null;
    return {
      id: row.id,
      source: readable(row.source),
      target: readable(row.target),
      status: row.status,
      enabled: row.enabled,
      origin: row.origin,
      createdAt: row.createdAt,
      /** Where it leads in the end, when that is not `target`. */
      endsAt: end && end.steps > 1 ? readable(end.target) : null,
    };
  };

  const save = async (input: RedirectInput, id?: number) => {
    const problems: { path: string[]; message: string }[] = [];
    const read = (path: 'source' | 'target', reader: (text: string) => string): string => {
      try {
        return reader(input[path]);
      } catch (error) {
        if (!(error instanceof AddressError)) throw error;
        problems.push({ path: [path], message: error.message });
        return '';
      }
    };
    const refuse = () => {
      throw new errors.ValidationError(problems[0].message, { errors: problems });
    };

    const source = read('source', readSource);
    const target = read('target', readTarget);
    if (problems.length) refuse();

    const data = { ...input, source, target, sourceHash: hashOf(source) };

    const refuseIfTaken = async () => {
      const same = await query().findOne({ where: { sourceHash: data.sourceHash } });
      if (!same || same.id === id) return;
      problems.push({ path: ['source'], message: 'This address already has a redirect.' });
      refuse();
    };
    await refuseIfTaken();

    const circle =
      data.enabled &&
      (await circleFrom(data, async (path) => {
        const next = await findActive(path);
        return next?.id === id ? undefined : next;
      }));
    if (circle) {
      problems.push({ path: ['target'], message: circleMessage(circle) });
      refuse();
    }

    try {
      const row = id
        ? await query().update({ where: { id }, data })
        : await query().create({ data: { ...data, origin: 'manual' } });
      return row ? await present(row) : null;
    } catch (error) {
      // Somebody else may have saved the same address since we looked.
      await refuseIfTaken();
      throw error;
    }
  };

  return {
    save,

    async find({ search, origin, enabled }: Filters, page: number, pageSize: number) {
      const text = search?.trim();
      // Stored encoded, searched for as people write it.
      const encoded = text && encodeURI(text).replace(/%25/g, '%');
      const where = {
        ...(origin ? { origin } : {}),
        ...(enabled === undefined ? {} : { enabled }),
        ...(encoded
          ? { $or: [{ source: { $containsi: encoded } }, { target: { $containsi: encoded } }] }
          : {}),
      };
      const [rows, total] = await Promise.all([
        query().findMany({
          where,
          orderBy: { id: 'desc' },
          limit: pageSize,
          offset: (page - 1) * pageSize,
        }),
        query().count({ where }),
      ]);
      return {
        data: await Promise.all(rows.map(present)),
        meta: { page, pageSize, total, pageCount: Math.ceil(total / pageSize) },
      };
    },

    async findOne(id: number): Promise<Redirect | null> {
      return query().findOne({ where: { id } });
    },

    async remove(ids: number[]): Promise<number> {
      const { count } = await query().deleteMany({ where: { id: { $in: ids } } });
      return count;
    },

    /** What the site asks for: where a path went. Null when it did not go anywhere. */
    async lookup(path: string): Promise<{ target: string; status: number } | null> {
      const source = readRequest(path);
      const found = source && (await findActive(source));
      const end = found && (await follow(found, findActive));
      return end ? { target: end.target, status: end.status } : null;
    },

    /** Every redirect that is on, for sites that are built ahead of time. */
    async list(): Promise<Step[]> {
      const rows = await readAll({ enabled: true });
      const bySource = new Map(rows.map((row) => [row.source, row]));
      const steps = await Promise.all(
        rows.map(async (row) => {
          const end = await follow(row, (path) => bySource.get(path));
          return end && { source: row.source, target: end.target, status: end.status };
        })
      );
      return steps.filter((step) => step !== null);
    },

    async exportCsv(): Promise<string> {
      return writeCsv(await readAll());
    },

    /**
     * Reads a file, and unless it is a dry run, saves what is right in it. An old
     * address that already has a redirect gets the one from the file.
     */
    async importCsv(text: string, dryRun: boolean) {
      const { rows, errors: problems } = readCsv(text);
      if (rows.length + problems.length > IMPORT_LIMIT) {
        throw new errors.ValidationError(
          `A file can hold up to ${IMPORT_LIMIT.toLocaleString('en')} redirects. Split it and import the parts.`
        );
      }

      const existing = new Map((await readAll()).map((row) => [row.source, row]));
      const planned = new Map<string, RedirectInput>(existing);
      for (const row of rows) planned.set(row.source, row);

      // Only now, because a later line can undo the circle an earlier one makes.
      const find = (path: string) => {
        const next = planned.get(path);
        return next?.enabled ? next : undefined;
      };
      const good: typeof rows = [];
      const bad: LineError[] = [...problems];
      for (const row of rows) {
        const circle = row.enabled ? await circleFrom(row, find) : null;
        if (!circle) {
          good.push(row);
          continue;
        }
        bad.push({ line: row.line, message: circleMessage(circle) });
        const previous = existing.get(row.source);
        if (previous) planned.set(row.source, previous);
        else planned.delete(row.source);
      }

      const isSame = (row: RedirectInput, old: Redirect) =>
        row.target === old.target && row.status === old.status && row.enabled === old.enabled;
      const added = good.filter((row) => !existing.has(row.source));
      const changed = good.filter(
        (row) => existing.has(row.source) && !isSame(row, existing.get(row.source)!)
      );

      if (!dryRun) {
        await strapi.db.transaction(async () => {
          const now = new Date();
          const toData = ({ source, target, status, enabled }: RedirectInput) => ({
            source,
            sourceHash: hashOf(source),
            target,
            status,
            enabled,
            origin: 'import',
            updatedAt: now,
          });
          for (let i = 0; i < added.length; i += BATCH) {
            await query().createMany({
              data: added.slice(i, i + BATCH).map((row) => ({ ...toData(row), createdAt: now })),
            });
          }
          for (const row of changed) {
            await query().update({
              where: { id: existing.get(row.source)!.id },
              data: toData(row),
            });
          }
        });
      }

      return {
        added: added.length,
        changed: changed.length,
        unchanged: good.length - added.length - changed.length,
        errors: bad.sort((a, b) => a.line - b.line),
      };
    },

    /**
     * An entry's pages moved. Leaves a redirect at each address they left, and
     * clears the ones they arrived at.
     */
    async recordMove({ before, after }: Move): Promise<void> {
      const live = new Set(after.values());

      await strapi.db.transaction(async () => {
        for (const [locale, address] of after) {
          if (before.get(locale) === address) continue;
          // A page lives here now, so nothing may lead away from it. What we made
          // ourselves can go; what somebody typed is only switched off.
          const where = { sourceHash: hashOf(address) };
          await query().deleteMany({ where: { ...where, origin: 'automatic' } });
          await query().updateMany({ where, data: { enabled: false } });
        }

        for (const [locale, old] of before) {
          const address = after.get(locale);
          // Another language may still use the old address.
          if (!address || address === old || live.has(old)) continue;

          // Addresses that led to the old one lead straight to the new one.
          await query().updateMany({
            where: { origin: 'automatic', target: old },
            data: { target: address },
          });

          const existing = await query().findOne({ where: { sourceHash: hashOf(old) } });
          if (existing?.enabled && existing.origin !== 'automatic') continue;
          const data = {
            source: old,
            sourceHash: hashOf(old),
            target: address,
            status: 301,
            enabled: true,
            origin: 'automatic',
          };
          if (existing) await query().update({ where: { id: existing.id }, data });
          else await query().create({ data });
        }
      });
    },
  };
};

export default redirects;
