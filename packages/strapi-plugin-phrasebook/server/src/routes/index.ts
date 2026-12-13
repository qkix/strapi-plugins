const config = { policies: ['admin::isAuthenticatedAdmin', 'plugin::phrasebook.canTranslate'] };

export default {
  admin: {
    type: 'admin',
    routes: [
      { method: 'GET', path: '/status/:uid/:documentId', handler: 'translate.status', config },
      { method: 'POST', path: '/preview', handler: 'translate.preview', config },
      { method: 'POST', path: '/apply', handler: 'translate.apply', config },
    ],
  },
};
