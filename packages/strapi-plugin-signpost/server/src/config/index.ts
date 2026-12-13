import type { Address } from '../types';

export default {
  default: {
    /**
     * Where the entries of a content type live on the site, by uid. When a
     * published entry moves from one address to another, the old one gets a
     * redirect.
     *
     *   addresses: {
     *     'api::page.page': '/{slug}',
     *     'api::article.article': ({ locale, slug }) =>
     *       locale === 'en' ? `/blog/${slug}` : `/${locale}/blog/${slug}`,
     *   }
     *
     * Empty means no redirect is ever made on its own.
     */
    addresses: {} as Record<string, Address>,
  },

  validator({ addresses = {} }: { addresses?: unknown } = {}) {
    if (typeof addresses !== 'object' || addresses === null || Array.isArray(addresses)) {
      throw new Error(
        '[signpost] config.addresses must be an object of addresses by content type uid, e.g. { "api::page.page": "/{slug}" }'
      );
    }
    for (const [uid, address] of Object.entries(addresses)) {
      const valid =
        typeof address === 'function' || (typeof address === 'string' && address.startsWith('/'));
      if (!valid) {
        throw new Error(
          `[signpost] config.addresses["${uid}"] must be a path starting with "/", e.g. "/blog/{slug}", or a function that returns one`
        );
      }
    }
  },
};
