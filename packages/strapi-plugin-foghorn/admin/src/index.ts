import { FoghornPanel } from './components/FoghornPanel';
import { PLUGIN_ID } from './pluginId';

export default {
  register(app: any) {
    app.registerPlugin({ id: PLUGIN_ID, name: PLUGIN_ID, isReady: true });
  },

  bootstrap(app: any) {
    app.getPlugin('content-manager').apis.addEditViewSidePanel([FoghornPanel]);
  },
};

export { PLUGIN_ID } from './pluginId';
