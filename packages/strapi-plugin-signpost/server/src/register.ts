import type { Core } from '@strapi/strapi';

import { PLUGIN_ID } from './uids';

const register = ({ strapi }: { strapi: Core.Strapi }) => {
  // Cast: `strapi.admin` is typed as a generic plugin, so the action provider is
  // not on the public surface even though it is the documented way in.
  const { actionProvider } = (strapi.admin as any).services.permission;

  actionProvider.registerMany([
    { section: 'plugins', displayName: 'See redirects', uid: 'read', pluginName: PLUGIN_ID },
    { section: 'plugins', displayName: 'Change redirects', uid: 'manage', pluginName: PLUGIN_ID },
  ]);
};

export default register;
