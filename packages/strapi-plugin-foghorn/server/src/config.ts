export interface SeoFields {
  title?: string;
  description?: string;
  image?: string;
}

export interface Settings {
  site: string;
  siteName: string;
  addresses: Record<string, string>;
  fields: Record<string, SeoFields>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isWebsite = (value: unknown): boolean => {
  try {
    return ['http:', 'https:'].includes(new URL(value as string).protocol);
  } catch {
    return false;
  }
};

const KNOWN_FIELDS = ['title', 'description', 'image'];

const fail = (message: string): never => {
  throw new Error(`[foghorn] ${message}`);
};

export default {
  default: {
    /** The address of the site, e.g. `https://www.example.com`. Only shown in the previews. */
    site: '',
    /** The name search engines show above the address. The domain, when empty. */
    siteName: '',
    /** Where entries live on the site, by content type: `{ 'api::page.page': '/{slug}' }`. */
    addresses: {},
    /**
     * For content types without an SEO component, which fields do its job:
     * `{ 'api::article.article': { title: 'title', description: 'excerpt' } }`.
     */
    fields: {},
  } as Settings,

  validator({ site, siteName, addresses = {}, fields = {} }: Record<string, unknown> = {}) {
    if (site && !isWebsite(site)) {
      fail('config.site must be a whole address, e.g. "https://www.example.com"');
    }
    if (siteName !== undefined && typeof siteName !== 'string') {
      fail('config.siteName must be text');
    }
    if (!isObject(addresses)) {
      return fail(
        'config.addresses must be an object of paths by content type uid, e.g. { "api::page.page": "/{slug}" }'
      );
    }
    for (const [uid, address] of Object.entries(addresses)) {
      if (typeof address !== 'string' || !address.startsWith('/')) {
        fail(`config.addresses["${uid}"] must be a path starting with "/", e.g. "/blog/{slug}"`);
      }
    }
    if (!isObject(fields)) {
      return fail(
        'config.fields must be an object by content type uid, e.g. { "api::article.article": { title: "title" } }'
      );
    }
    for (const [uid, names] of Object.entries(fields)) {
      const isValid =
        isObject(names) &&
        Object.entries(names).every(
          ([key, name]) => KNOWN_FIELDS.includes(key) && typeof name === 'string' && name
        );
      if (!isValid) {
        fail(
          `config.fields["${uid}"] may name a field for each of: ${KNOWN_FIELDS.join(', ')}, e.g. { title: "title" }`
        );
      }
    }
  },
};
