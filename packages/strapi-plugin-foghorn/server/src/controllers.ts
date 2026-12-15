import type { Core } from '@strapi/strapi';

/**
 * All the server does. The entry is read from the form in the browser, so
 * nobody gets to see content here that their role does not already show them.
 */
const settings = ({ strapi }: { strapi: Core.Strapi }) => ({
  find(ctx: any) {
    const read = (key: string) => strapi.config.get(`plugin::foghorn.${key}`);
    ctx.body = {
      data: {
        site: read('site'),
        siteName: read('siteName'),
        addresses: read('addresses'),
        fields: read('fields'),
      },
    };
  },
});

export default { settings };
