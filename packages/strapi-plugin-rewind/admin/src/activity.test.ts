import { createIntl } from 'react-intl';
import { describe, expect, it } from 'vitest';

import { describeDetails, entryPath, fromPicker, startOfDay, toPicker } from './activity';
import type { ActivityRow } from './activity';

const { formatMessage } = createIntl({ locale: 'en', messages: {} });

describe('days', () => {
  it('begin and end on the clock of the reader', () => {
    expect(startOfDay('2026-12-13')).toBe(new Date(2026, 11, 13).toISOString());
    expect(startOfDay('2026-12-31', 1)).toBe(new Date(2027, 0, 1).toISOString());
  });

  it('go into the date picker the way it reads them, and come out as picked', () => {
    expect(fromPicker(new Date(2026, 11, 3))).toBe('2026-12-03');
    expect(toPicker('2026-12-03').toISOString()).toBe('2026-12-03T00:00:00.000Z');
  });
});

it('names permissions on content types without the uid around them', () => {
  expect(
    describeDetails(
      {
        added: ['read api::article.article', 'plugin::rewind.activity.read'],
        removed: [],
      },
      formatMessage
    )
  ).toEqual([{ label: 'Added', values: ['read article', 'plugin::rewind.activity.read'] }]);
});

it('links to what is still there', () => {
  const row = {
    contentType: { uid: 'api::article.article', name: 'Article', kind: 'collectionType' },
    documentId: 'abc',
    exists: true,
    locale: 'pl',
  } as ActivityRow;
  expect(entryPath(row)).toBe(
    '/content-manager/collection-types/api::article.article/abc?plugins[i18n][locale]=pl'
  );
  expect(entryPath({ ...row, exists: false })).toBeNull();
});
