import type { Core } from '@strapi/strapi';

const config = ({
  env,
}: Core.Config.Shared.ConfigParams): Core.Config.Admin => ({
  auth: {
    secret: env('ADMIN_JWT_SECRET'),
  },
  apiToken: {
    salt: env('API_TOKEN_SALT'),
  },
  transfer: {
    token: {
      salt: env('TRANSFER_TOKEN_SALT'),
    },
  },
  // Where an entry lives on the site. Strapi's preview and Sidecar both ask this.
  // Articles are shown by the React example; nothing here shows a Page.
  preview: {
    enabled: true,
    config: {
      allowedOrigins: [env('PREVIEW_URL', 'http://localhost:5173')],
      async handler(uid, { documentId, status }) {
        if (uid !== 'api::article.article') return undefined;
        const site = env('PREVIEW_URL', 'http://localhost:5173');
        return `${site}/?article=${documentId}&status=${status}`;
      },
    },
  },
  secrets: {
    encryptionKey: env('ENCRYPTION_KEY'),
  },
  flags: {
    nps: env.bool('FLAG_NPS', true),
    promoteEE: env.bool('FLAG_PROMOTE_EE', true),
  },
});

export default config;
