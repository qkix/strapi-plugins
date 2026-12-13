import type { Core } from '@strapi/strapi';

import { errors } from '@strapi/utils';

import { checkFrame } from '../frame';
import type { Address, Entry } from '../services/preview';
import { PLUGIN_ID } from '../uids';

const preview = ({ strapi }: { strapi: Core.Strapi }) => {
  const service = () => strapi.plugin(PLUGIN_ID).service('preview');

  const readEntry = (ctx: any): Entry => {
    const { uid } = ctx.params;
    const { documentId, locale, status } = ctx.query;
    const type = (strapi.contentTypes as any)[uid];

    if (!type || typeof documentId !== 'string' || !documentId) {
      throw new errors.ValidationError('Name a content type and a documentId.');
    }
    if (locale !== undefined && typeof locale !== 'string') {
      throw new errors.ValidationError('Not a valid locale.');
    }
    // A type without drafts has only what is published.
    const hasDrafts = type.options?.draftAndPublish ?? false;
    return {
      uid,
      documentId,
      ...(locale ? { locale } : {}),
      status: hasDrafts && status !== 'published' ? 'draft' : 'published',
    };
  };

  /** "Not yours" and "not there" get the same answer, so that nobody can tell them apart. */
  const addressFor = async (ctx: any): Promise<Address> => {
    const entry = readEntry(ctx);
    if (!(await service().isReadable(entry, ctx.state.userAbility))) {
      throw new errors.NotFoundError('There is no such entry that you can read.');
    }
    return service().addressOf(entry);
  };

  return {
    async address(ctx: any) {
      ctx.body = { data: await addressFor(ctx) };
    },

    async check(ctx: any) {
      const { origin } = ctx.query;
      let admin: string;
      try {
        // Only the browser knows the address the admin is opened at.
        admin = new URL(origin).origin;
      } catch {
        throw new errors.ValidationError('Pass the origin of the admin panel.');
      }
      if (admin === 'null') throw new errors.ValidationError('Not a valid origin.');

      const address = await addressFor(ctx);
      if (address.state !== 'ready') return ctx.notFound('This entry has no preview.');
      ctx.body = { data: await checkFrame(address.url, admin) };
    },
  };
};

export default preview;
