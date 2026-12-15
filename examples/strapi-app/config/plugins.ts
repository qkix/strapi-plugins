import type { Core } from '@strapi/strapi';

const config = ({
  env,
}: Core.Config.Shared.ConfigParams): Core.Config.Plugin => ({
  /**
   * In a normal install Strapi finds this plugin on its own. Here it cannot:
   * plugin discovery requires the package relative to @strapi/core in the root
   * node_modules, and a workspace package is only linked into this app. An
   * explicit `resolve` points Strapi straight at the source package, which is
   * also what makes the example run against the working tree.
   */
  'better-blocks': {
    enabled: true,
    resolve: '../../packages/strapi-plugin-better-blocks',
  },
  /** Same reason as above: a workspace package needs pointing at explicitly. */
  chartkit: {
    enabled: true,
    resolve: '../../packages/strapi-plugin-chartkit',
  },
  /**
   * Rewind tracks nothing until it is told what to track - the default is an
   * empty list, so that installing it cannot quietly start writing a row on
   * every save. Here it watches the one content type this example has.
   */
  rewind: {
    enabled: true,
    resolve: '../../packages/strapi-plugin-rewind',
    config: {
      // Page as well as Article, because Page is the one with a relation - and
      // a relation is where a version has to remember what it pointed at, not
      // just which row it was.
      contentTypes: ['api::article.article', 'api::page.page'],
      // Who did what across the project, under Settings > Activity log.
      activityLog: { enabled: true },
    },
  },
  /**
   * Greenlight holds a document at its review stage until it is approved, and
   * refuses to publish it before then. Same `resolve` reason as above.
   *
   * Nothing is under review until a workflow says so - that lives in the
   * database and is edited from the admin panel, not here - so enabling it in
   * the playground changes nothing until a workflow exists.
   */
  greenlight: {
    enabled: true,
    resolve: '../../packages/strapi-plugin-greenlight',
  },
  /**
   * Blueprint draws the schema - content types, components and dynamic zones -
   * as SVG. Nothing to configure; it only reads. Same `resolve` reason as above.
   */
  blueprint: {
    enabled: true,
    resolve: '../../packages/strapi-plugin-blueprint',
  },
  /**
   * Ferry moves content in and out as JSON or CSV. Nothing to configure: it
   * carries whatever content types exist, and `exclude` is for projects that
   * have something which must not leave. Same `resolve` reason as above.
   */
  ferry: {
    enabled: true,
    resolve: '../../packages/strapi-plugin-ferry',
  },
  /**
   * Phrasebook translates a document into another locale. It sends text to
   * whichever provider is named in `.env`, and to nobody until one is - without
   * it the panel only says what is missing. Same `resolve` reason as above.
   */
  phrasebook: {
    enabled: true,
    resolve: '../../packages/strapi-plugin-phrasebook',
    config: {
      provider: env('PHRASEBOOK_PROVIDER') || undefined,
      apiKey: env('PHRASEBOOK_API_KEY') || undefined,
      model: env('PHRASEBOOK_MODEL') || undefined,
      baseUrl: env('PHRASEBOOK_BASE_URL') || undefined,
      glossary: ['Strapi', 'Better Blocks', 'Chartkit'],
    },
  },
  /**
   * Signpost keeps old addresses working. Pages are the one type here with a
   * slug, and this says where they live on the site: rename a published page and
   * a redirect appears under Redirects. Same `resolve` reason as above.
   */
  signpost: {
    enabled: true,
    resolve: '../../packages/strapi-plugin-signpost',
    config: {
      addresses: {
        'api::page.page': ({
          locale,
          slug,
        }: {
          locale: string;
          slug?: string;
        }) =>
          slug ? (locale === 'en' ? `/${slug}` : `/${locale}/${slug}`) : null,
      },
    },
  },
  /**
   * Sidecar shows the site next to the editor. It has no settings of its own:
   * where an entry lives on the site is said once, in `admin.ts`, under `preview`.
   */
  sidecar: {
    enabled: true,
    resolve: '../../packages/strapi-plugin-sidecar',
  },
  /**
   * Foghorn checks what search engines and social networks will show. It finds the
   * `shared.seo` component by itself; this only says what address to show in the
   * preview. Same `resolve` reason as above.
   */
  foghorn: {
    enabled: true,
    resolve: '../../packages/strapi-plugin-foghorn',
    config: {
      site: 'https://www.example.com',
      siteName: 'Example',
      addresses: { 'api::page.page': '/{slug}' },
    },
  },
  /**
   * Mux Video Uploader - enables the "Mux" source button in the Better Blocks
   * video block, which lists and searches Mux assets through this plugin's
   * admin API. Credentials come from a Mux **Access Token** (Mux dashboard →
   * Settings → Access Tokens, Full Access) and live in `.env`, never here.
   *
   * Gated on the credentials being present so the playground still boots
   * without them - the video block simply hides its Mux button.
   */
  'mux-video-uploader': {
    enabled: Boolean(env('MUX_ACCESS_TOKEN_ID') && env('MUX_SECRET_KEY')),
    config: {
      accessTokenId: env('MUX_ACCESS_TOKEN_ID'),
      secretKey: env('MUX_SECRET_KEY'),
      // Optional - only needed for upload webhooks and signed playback.
      webhookSigningSecret: env('MUX_WEBHOOK_SIGNING_SECRET'),
      playbackSigningId: env('MUX_SIGNING_KEY_ID'),
      playbackSigningSecret: env('MUX_SIGNING_KEY_PRIVATE_KEY'),
    },
  },
});

export default config;
