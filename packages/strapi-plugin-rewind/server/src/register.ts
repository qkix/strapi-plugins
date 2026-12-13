import type { Core } from '@strapi/strapi';

/**
 * The permission to read the activity log exists only while the log does. That
 * also hides the page: the admin panel shows a link to those who hold its
 * permission, and nobody can hold one that is not registered.
 */
const register = ({ strapi }: { strapi: Core.Strapi }) => {
  if (!strapi.config.get('plugin::rewind.activityLog.enabled')) return;

  // Cast: `strapi.admin` is typed as a generic plugin, so the action provider is
  // not on the public surface even though it is the documented way in.
  const { actionProvider } = (strapi.admin as any).services.permission;

  actionProvider.registerMany([
    {
      section: 'plugins',
      displayName: 'Read the activity log',
      uid: 'activity.read',
      pluginName: 'rewind',
    },
  ]);
};

export default register;
