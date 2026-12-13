import type { Core } from '@strapi/strapi';

export interface Entry {
  uid: string;
  documentId: string;
  locale?: string;
  status: 'draft' | 'published';
}

/**
 * - `ready`: there is an address
 * - `none`: the project decided this entry has no page
 * - `setup`: nobody has told Strapi where entries live
 * - `failed`: the project's function threw, or returned something that is not an address
 */
export type Address = { state: 'ready'; url: string } | { state: 'none' | 'setup' | 'failed' };

/** Addresses may be relative, when the site and the admin share an origin. */
export const isWebAddress = (url: unknown): url is string => {
  if (typeof url !== 'string') return false;
  try {
    return ['http:', 'https:'].includes(new URL(url, 'http://localhost').protocol);
  } catch {
    return false;
  }
};

const preview = ({ strapi }: { strapi: Core.Strapi }) => {
  const contentManager = (name: string): any => strapi.plugin('content-manager').service(name);

  return {
    /**
     * Whether somebody may read this entry.
     *
     * The address often carries the secret that opens drafts on the site, so it
     * is as private as the entry itself.
     */
    async isReadable({ uid, documentId, locale, status }: Entry, userAbility: any) {
      const checker = contentManager('permission-checker').create({ userAbility, model: uid });
      if (checker.cannot.read()) return false;

      // With whatever the role's conditions look at: "is the creator" needs the creator.
      const query = await checker.sanitizedQuery.read({});
      const populate = await contentManager('populate-builder')(uid)
        .populateFromQuery(query)
        .build();
      const entry = await strapi
        .documents(uid as never)
        .findOne({ documentId, status, populate, ...(locale ? { locale } : {}) } as never);

      return Boolean(entry) && !checker.cannot.read(entry);
    },

    /** Asks the function in `config/admin.ts`, the same one Strapi's own preview uses. */
    async addressOf({ uid, ...params }: Entry): Promise<Address> {
      // Through the registry, because a version without the feature has no such service.
      const services = (strapi.plugin('content-manager') as any).services ?? {};
      if (!services.preview || !services['preview-config']) return { state: 'setup' };
      if (!contentManager('preview-config').isConfigured()) return { state: 'setup' };

      let url: unknown;
      try {
        url = await contentManager('preview').getPreviewUrl(uid, params);
      } catch {
        // Strapi has logged the reason already.
        return { state: 'failed' };
      }
      if (!url) return { state: 'none' };
      if (!isWebAddress(url)) {
        strapi.log.warn(`[sidecar] the preview handler returned something that is not an address`);
        return { state: 'failed' };
      }
      return { state: 'ready', url };
    },
  };
};

export default preview;
