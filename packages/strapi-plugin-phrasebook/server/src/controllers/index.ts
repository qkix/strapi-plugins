import type { Core } from '@strapi/strapi';
import { validateYupSchema, yup } from '@strapi/utils';

import type { Actor } from '../services/translation';
import { PLUGIN_ID } from '../uids';

const job = {
  uid: yup.string().required(),
  documentId: yup.string().required(),
  sourceLocale: yup.string().required(),
  targetLocale: yup.string().required(),
};

const validatePreview = validateYupSchema(yup.object(job).required());

const validateApply = validateYupSchema(
  yup
    .object({
      ...job,
      hash: yup.string().required(),
      fields: yup.array().of(yup.string().required()).required(),
      translations: yup.object().required(),
    })
    .required(),
  // Keyed by segment id, which no schema can list in advance.
  { strict: true }
);

const translate = ({ strapi }: { strapi: Core.Strapi }) => {
  const service = () => strapi.plugin(PLUGIN_ID).service('translation');
  const actor = (ctx: any): Actor => ({
    userAbility: ctx.state.userAbility,
    user: ctx.state.user,
  });

  return {
    async status(ctx: any) {
      const { uid, documentId } = ctx.params;
      ctx.body = { data: await service().status(uid, documentId, actor(ctx)) };
    },

    async preview(ctx: any) {
      await validatePreview(ctx.request.body);
      ctx.body = { data: await service().preview(ctx.request.body, actor(ctx)) };
    },

    async apply(ctx: any) {
      await validateApply(ctx.request.body);
      ctx.body = { data: await service().apply(ctx.request.body, actor(ctx)) };
    },
  };
};

export default { translate };
