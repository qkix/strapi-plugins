import { TranslatePanel } from './components/TranslatePanel';
import { PLUGIN_ID } from './pluginId';

export default {
  register(app: any) {
    app.registerPlugin({ id: PLUGIN_ID, name: PLUGIN_ID, isReady: true });
  },

  bootstrap(app: any) {
    app
      .getPlugin('content-manager')
      .apis.addEditViewSidePanel((panels: any[]) => [...panels, TranslatePanel]);
  },
};

export { PLUGIN_ID } from './pluginId';
