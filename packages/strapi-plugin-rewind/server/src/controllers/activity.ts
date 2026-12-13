import type { Core } from '@strapi/strapi';

import { errors } from '@strapi/utils';

import type { ActivityFilters } from '../services/activity';

const FILTERS = ['actor', 'action', 'contentType', 'from', 'to'] as const;

const readFilters = (ctx: any): ActivityFilters => {
  const filters: ActivityFilters = {};
  for (const name of FILTERS) {
    const value = ctx.query[name];
    if (value === undefined || value === '') continue;
    const isDate = name === 'from' || name === 'to';
    const valid =
      typeof value === 'string' &&
      (!isDate || !Number.isNaN(Date.parse(value))) &&
      (name !== 'actor' || /^[a-z-]+:\d*$/.test(value));
    if (!valid) throw new errors.ValidationError(`${name} is not a valid filter.`);
    filters[name] = value;
  }
  return filters;
};

const activity = ({ strapi }: { strapi: Core.Strapi }) => {
  const service = () => strapi.plugin('rewind').service('activity');

  return {
    async find(ctx: any) {
      const page = Math.max(Math.trunc(Number(ctx.query.page)) || 1, 1);
      const pageSize = Math.min(Math.max(Math.trunc(Number(ctx.query.pageSize)) || 20, 1), 100);
      ctx.body = await service().find(readFilters(ctx), page, pageSize);
    },

    async options(ctx: any) {
      ctx.body = { data: await service().options() };
    },

    async export(ctx: any) {
      ctx.body = { data: await service().exportCsv(readFilters(ctx)) };
    },
  };
};

export default activity;
