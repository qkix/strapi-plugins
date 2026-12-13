const allowed = (action: 'read' | 'manage') => ({
  policies: [
    'admin::isAuthenticatedAdmin',
    { name: 'admin::hasPermissions', config: { actions: [`plugin::signpost.${action}`] } },
  ],
});

export default {
  admin: {
    type: 'admin',
    routes: [
      { method: 'GET', path: '/redirects', handler: 'admin.find', config: allowed('read') },
      { method: 'POST', path: '/redirects', handler: 'admin.create', config: allowed('manage') },
      { method: 'PUT', path: '/redirects/:id', handler: 'admin.update', config: allowed('manage') },
      {
        method: 'POST',
        path: '/redirects/delete',
        handler: 'admin.remove',
        config: allowed('manage'),
      },
      { method: 'POST', path: '/import', handler: 'admin.import', config: allowed('manage') },
      { method: 'GET', path: '/export', handler: 'admin.export', config: allowed('read') },
    ],
  },

  'content-api': {
    type: 'content-api',
    routes: [
      {
        // Open, because it says nothing a visitor could not find out by going
        // to that address on the site.
        method: 'GET',
        path: '/lookup',
        handler: 'redirects.lookup',
        config: { auth: false },
      },
      {
        // The whole list can give away pages that are not announced yet, so this
        // one needs a token or a role, like any other content.
        method: 'GET',
        path: '/redirects',
        handler: 'redirects.find',
      },
    ],
  },
};
