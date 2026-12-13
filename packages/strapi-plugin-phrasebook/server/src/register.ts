import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from './uids';

const register = ({ strapi }: { strapi: Core.Strapi }) => {
  // Cast: `strapi.admin` is typed as a generic plugin, so the action provider is
  // not on the public surface even though it is the documented way in.
  const { actionProvider } = (strapi.admin as any).services.permission;

  actionProvider.registerMany([
    {
      section: 'plugins',
      displayName: 'Translate content',
      uid: 'translate',
      pluginName: PLUGIN_ID,
    },
  ]);
};

export default register;
