import { SidecarPanel } from './components/SidecarPanel';
import { PLUGIN_ID } from './pluginId';
import { listenForSites } from './site';

export default {
  register(app: any) {
    app.registerPlugin({ id: PLUGIN_ID, name: PLUGIN_ID, isReady: true });
  },

  bootstrap(app: any) {
    listenForSites();
    app.getPlugin('content-manager').apis.addEditViewSidePanel((panels: any[]) => {
      // Right under Save and Publish. At the end of the column it would be below
      // the fold, and it is something people open and close all day.
      const after = panels.findIndex(({ type }) => type === 'actions') + 1;
      return [...panels.slice(0, after), SidecarPanel, ...panels.slice(after)];
    });
  },
};

export { PLUGIN_ID } from './pluginId';
