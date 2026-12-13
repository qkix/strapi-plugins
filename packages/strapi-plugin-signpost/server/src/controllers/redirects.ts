import type { Core } from '@strapi/strapi';

import { errors } from '@strapi/utils';

import { PLUGIN_ID } from '../uids';

/** What the site calls. */
const redirects = ({ strapi }: { strapi: Core.Strapi }) => {
  const service = () => strapi.plugin(PLUGIN_ID).service('redirects');

  return {
    /** Null rather than 404: "this path did not move" is an answer, not a failure. */
    async lookup(ctx: any) {
      const { path } = ctx.query;
      if (typeof path !== 'string' || !path) {
        throw new errors.ValidationError('Pass the path to look up as ?path=/old-page.');
      }
      ctx.body = { data: await service().lookup(path) };
    },

    async find(ctx: any) {
      ctx.body = { data: await service().list() };
    },
  };
};

export default redirects;
