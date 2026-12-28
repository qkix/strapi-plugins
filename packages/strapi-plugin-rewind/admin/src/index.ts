import { HistoryPanel } from './components/HistoryPanel';
import { PLUGIN_ID } from './pluginId';
import { getTranslation, prefixTranslations } from './utils/getTranslation';

export default {
  register(app: any) {
    app.registerPlugin({ id: PLUGIN_ID, name: PLUGIN_ID, isReady: true });

    /**
     * Under Settings, because it is for whoever runs the project rather than for
     * editors. The server only registers the permission while the log is on, so
     * with the log off nobody sees this.
     */
    app.createSettingSection(
      {
        id: PLUGIN_ID,
        intlLabel: { id: getTranslation('settings.section'), defaultMessage: 'Rewind' },
      },
      [
        {
          id: `${PLUGIN_ID}-activity`,
          to: `/settings/${PLUGIN_ID}/activity`,
          intlLabel: { id: getTranslation('settings.activity'), defaultMessage: 'Activity log' },
          Component: async () => {
            const { ProtectedActivityPage } = await import('./pages/ActivityPage');
            return { default: ProtectedActivityPage };
          },
          permissions: [{ action: `plugin::${PLUGIN_ID}.activity.read`, subject: null }],
        },
      ]
    );
  },

  bootstrap(app: any) {
    /**
     * `addEditViewSidePanel` is the supported way in. The older
     * `injectComponent('editView', 'right-links')` still works but crowds the
     * header, and `editView.informations` is marked internal in Strapi's docs.
     */
    app.getPlugin('content-manager').apis.addEditViewSidePanel([HistoryPanel]);
  },

  async registerTrads({ locales }: { locales: string[] }) {
    return Promise.all(
      locales.map(async (locale) => {
        try {
          const { default: data } = await import(`./translations/${locale}.json`);
          return { data: prefixTranslations(data), locale };
        } catch {
          return { data: {}, locale };
        }
      })
    );
  },
};

export { PLUGIN_ID } from './pluginId';
/**
 * The hook a package owning a field format uses to render its own diff - see
 * diffRegistry for why this is a registry and not a switch.
 */
export { registerDiffRenderer } from './diffRegistry';
export type { DiffRenderer, FieldChange, DiffSpan } from './diffRegistry';
