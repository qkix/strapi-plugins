export default {
  admin: {
    type: 'admin',
    routes: [
      {
        method: 'GET',
        path: '/settings',
        handler: 'settings.find',
        config: { policies: ['admin::isAuthenticatedAdmin'] },
      },
    ],
  },
};
