import { BeaconPanel } from './components/BeaconPanel';
import { PLUGIN_ID } from './pluginId';

export default {
  register(app: any) {
    app.registerPlugin({ id: PLUGIN_ID, name: PLUGIN_ID, isReady: true });
  },

  bootstrap(app: any) {
    app.getPlugin('content-manager').apis.addEditViewSidePanel([BeaconPanel]);
  },
};

export { PLUGIN_ID } from './pluginId';
