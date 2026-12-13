/**
 * Any signed-in admin may call these. What they get is decided per document by
 * the access service, because a version is exactly as private as the document it
 * is a copy of: reading needs read, restoring and pinning need update.
 */
export default {
  type: 'admin',
  routes: [
    {
      method: 'GET',
      path: '/versions',
      handler: 'version.find',
      config: { policies: ['admin::isAuthenticatedAdmin'] },
    },
    {
      method: 'GET',
      path: '/versions/:id',
      handler: 'version.findOne',
      config: { policies: ['admin::isAuthenticatedAdmin'] },
    },
    {
      method: 'GET',
      path: '/versions/:id/diff',
      handler: 'version.diff',
      config: { policies: ['admin::isAuthenticatedAdmin'] },
    },
    {
      method: 'GET',
      path: '/versions/:id/preview',
      handler: 'version.preview',
      config: { policies: ['admin::isAuthenticatedAdmin'] },
    },
    {
      method: 'PUT',
      path: '/versions/:id/pin',
      handler: 'version.pin',
      config: { policies: ['admin::isAuthenticatedAdmin'] },
    },
    {
      method: 'POST',
      path: '/versions/:id/restore',
      handler: 'version.restore',
      config: { policies: ['admin::isAuthenticatedAdmin'] },
    },
  ],
};
