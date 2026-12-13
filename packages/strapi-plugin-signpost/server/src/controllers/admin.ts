import type { Core } from '@strapi/strapi';

import { errors } from '@strapi/utils';

import type { Filters } from '../services/redirects';
import type { RedirectInput } from '../types';
import { PLUGIN_ID } from '../uids';

const ORIGINS = ['manual', 'automatic', 'import'];

const readId = (value: unknown): number => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new errors.ValidationError('Not a valid id.');
  return id;
};

const readFilters = ({ search, origin, enabled }: any): Filters => ({
  ...(typeof search === 'string' ? { search } : {}),
  ...(ORIGINS.includes(origin) ? { origin } : {}),
  ...(enabled === 'true' || enabled === 'false' ? { enabled: enabled === 'true' } : {}),
});

const readInput = (body: any): RedirectInput => {
  const { source, target, status = 301, enabled = true } = body ?? {};
  if (
    typeof source !== 'string' ||
    typeof target !== 'string' ||
    typeof enabled !== 'boolean' ||
    (status !== 301 && status !== 302)
  ) {
    throw new errors.ValidationError('A redirect needs a source, a target and a type.');
  }
  return { source, target, status, enabled };
};

const admin = ({ strapi }: { strapi: Core.Strapi }) => {
  const service = () => strapi.plugin(PLUGIN_ID).service('redirects');

  return {
    async find(ctx: any) {
      const page = Math.max(Math.trunc(Number(ctx.query.page)) || 1, 1);
      const pageSize = Math.min(Math.max(Math.trunc(Number(ctx.query.pageSize)) || 20, 1), 100);
      ctx.body = await service().find(readFilters(ctx.query), page, pageSize);
    },

    async create(ctx: any) {
      ctx.body = { data: await service().save(readInput(ctx.request.body)) };
    },

    async update(ctx: any) {
      const id = readId(ctx.params.id);
      const current = await service().findOne(id);
      if (!current) return ctx.notFound('This redirect no longer exists.');
      // The switch in the list sends only what it changes.
      ctx.body = {
        data: await service().save(readInput({ ...current, ...ctx.request.body }), id),
      };
    },

    async remove(ctx: any) {
      const { ids } = ctx.request.body ?? {};
      if (!Array.isArray(ids)) throw new errors.ValidationError('Pass the ids to delete.');
      ctx.body = { data: { deleted: await service().remove(ids.map(readId)) } };
    },

    async import(ctx: any) {
      const { csv, dryRun = true } = ctx.request.body ?? {};
      if (typeof csv !== 'string') throw new errors.ValidationError('Pass the file as csv.');
      ctx.body = { data: await service().importCsv(csv, dryRun !== false) };
    },

    async export(ctx: any) {
      ctx.body = { data: await service().exportCsv() };
    },
  };
};

export default admin;
