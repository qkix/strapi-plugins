import { describe, expect, it } from 'vitest';

import { isValidLinkUrl } from './isValidLinkUrl';

describe('isValidLinkUrl', () => {
  it.each([
    'https://example.com',
    'https://example.com/page?a=1#form',
    'mailto:hi@example.com',
    'tel:+48123456789',
  ])('accepts the absolute url %s', (url) => {
    expect(isValidLinkUrl(url)).toBe(true);
  });

  it.each(['/', '/home', '/home?a=1#form'])(
    'accepts the root-relative url %s',
    (url) => {
      expect(isValidLinkUrl(url)).toBe(true);
    }
  );

  it.each(['#', '#form', '#form?plan=pro'])(
    'accepts the same-page anchor %s',
    (url) => {
      expect(isValidLinkUrl(url)).toBe(true);
    }
  );

  it.each(['', 'form', 'example.com', 'page#form', '?plan=pro'])(
    'rejects "%s"',
    (url) => {
      expect(isValidLinkUrl(url)).toBe(false);
    }
  );
});
