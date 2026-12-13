import { describe, expect, it } from 'vitest';

import { fitPreview, frameFor, usualPreview } from '../admin/src/size';
import { readHeaders } from '../server/src/frame';
import { isWebAddress } from '../server/src/services/preview';

const PAGE = 'https://www.example.com/blog/hello';
const ADMIN = 'https://cms.example.com';

const answer = (headers: Record<string, string>, admin = ADMIN, page = PAGE) =>
  readHeaders(new Headers(headers), new URL(page), new URL(admin)).result;

describe('what a site says about being framed', () => {
  it('may be framed when it says nothing', () => {
    expect(answer({})).toBe('ok');
    expect(answer({ 'content-security-policy': "default-src 'self'" })).toBe('ok');
  });

  it('reads X-Frame-Options', () => {
    expect(answer({ 'x-frame-options': 'DENY' })).toBe('blocked');
    expect(answer({ 'x-frame-options': 'SAMEORIGIN' })).toBe('blocked');
    expect(answer({ 'x-frame-options': 'sameorigin' }, 'https://www.example.com')).toBe('ok');
    // Gone from browsers, which ignore it.
    expect(answer({ 'x-frame-options': 'ALLOW-FROM https://other.example' })).toBe('ok');
  });

  it.each([
    ["'none'", 'blocked'],
    ["'self'", 'blocked'],
    ['', 'blocked'],
    ['*', 'ok'],
    ['https:', 'ok'],
    ['http:', 'ok'],
    ['https://cms.example.com', 'ok'],
    ['https://CMS.example.com/', 'ok'],
    ['http://cms.example.com', 'ok'],
    ['cms.example.com', 'ok'],
    ['cms.example.com:443', 'ok'],
    ['cms.example.com:*', 'ok'],
    ['cms.example.com:8443', 'blocked'],
    ['*.example.com', 'ok'],
    ['*.cms.example.com', 'blocked'],
    ['https://other.example', 'blocked'],
    ["'self' https://cms.example.com", 'ok'],
  ])('frame-ancestors %s is %s', (sources, result) => {
    expect(answer({ 'content-security-policy': `frame-ancestors ${sources}` })).toBe(result);
  });

  it('compares the port of a local admin', () => {
    const local = (source: string) =>
      answer(
        { 'content-security-policy': `frame-ancestors ${source}` },
        'http://localhost:1337',
        'http://localhost:3000/'
      );
    expect(local('http://localhost:1337')).toBe('ok');
    expect(local('http://localhost')).toBe('blocked');
    expect(local('http://localhost:*')).toBe('ok');
    expect(local('https:')).toBe('blocked');
  });

  it('needs every policy to agree, and prefers them to the old header', () => {
    expect(
      answer({
        'content-security-policy': `frame-ancestors ${ADMIN}, default-src *; frame-ancestors 'self'`,
      })
    ).toBe('blocked');
    expect(
      answer({ 'content-security-policy': `frame-ancestors ${ADMIN}`, 'x-frame-options': 'DENY' })
    ).toBe('ok');
  });
});

describe('an address from the project', () => {
  it('is a web address, or it is nothing', () => {
    expect(isWebAddress('https://example.com/a')).toBe(true);
    expect(isWebAddress('/preview?id=1')).toBe(true);
    expect(isWebAddress('javascript:alert(1)')).toBe(false);
    expect(isWebAddress('data:text/html,hi')).toBe(false);
    expect(isWebAddress('http://')).toBe(false);
    expect(isWebAddress({ url: 'https://example.com' })).toBe(false);
  });
});

describe('the width of the preview', () => {
  it('leaves room for the form', () => {
    expect(usualPreview(1440)).toBe(605);
    expect(fitPreview(5000, 1440)).toBe(780);
    expect(fitPreview(10, 1440)).toBe(360);
    expect(usualPreview(1080)).toBe(420);
  });

  it('gives the page the width of the screen it stands for', () => {
    const panel = { width: 640, height: 800 };
    expect(frameFor('panel', panel)).toEqual({ width: 640, height: 800, scale: 1 });
    expect(frameFor('phone', panel)).toEqual({ width: 390, height: 800, scale: 1 });
    expect(frameFor('computer', panel)).toEqual({ width: 1280, height: 1600, scale: 0.5 });
    expect(frameFor('computer', { width: 1600, height: 800 }).width).toBe(1600);
    expect(frameFor('phone', { width: 0, height: 0 })).toEqual({ width: 0, height: 0, scale: 1 });
  });
});
