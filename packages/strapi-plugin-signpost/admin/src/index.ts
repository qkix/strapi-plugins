import { Link } from '@strapi/icons';

import { PLUGIN_ID } from './pluginId';

export default {
  register(app: any) {
    app.registerPlugin({ id: PLUGIN_ID, name: PLUGIN_ID, isReady: true });

    app.addMenuLink({
      to: `/plugins/${PLUGIN_ID}`,
      icon: Link,
      // Named for what an editor is looking for, not for the plugin.
      intlLabel: { id: `${PLUGIN_ID}.menu.label`, defaultMessage: 'Redirects' },
      Component: async () => {
        const { ProtectedRedirectsPage } = await import('./pages/RedirectsPage');
        return { default: ProtectedRedirectsPage };
      },
      permissions: [{ action: `plugin::${PLUGIN_ID}.read`, subject: null }],
    });
  },
};

export { PLUGIN_ID } from './pluginId';
