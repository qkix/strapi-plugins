// Both answer only for an entry the caller may read. That depends on the entry,
// so it is checked in the controller rather than by a policy here.
const config = { policies: ['admin::isAuthenticatedAdmin'] };

export default {
  admin: {
    type: 'admin',
    routes: [
      { method: 'GET', path: '/address/:uid', handler: 'preview.address', config },
      { method: 'GET', path: '/check/:uid', handler: 'preview.check', config },
    ],
  },
};
