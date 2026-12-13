import { describe, expect, it } from 'vitest';

import { addressOf, readRequest, readSource, readTarget } from '../server/src/address';
import { circleFrom, follow } from '../server/src/chain';
import { readCsv, writeCsv } from '../server/src/csv';

describe('old addresses', () => {
  it.each([
    ['/old', '/old'],
    [' /old/ ', '/old'],
    ['/', '/'],
    ['https://example.com/old/', '/old'],
    ['/żółw', '/%C5%BC%C3%B3%C5%82w'],
    ['/%c5%bc', '/%C5%BC'],
    ['/a b', '/a%20b'],
  ])('reads %s', (input, output) => {
    expect(readSource(input)).toBe(output);
  });

  it.each([
    '',
    'old',
    '//evil.example',
    '/\\evil.example',
    '/old?id=1',
    '/old#top',
    'mailto:a@b.c',
  ])('refuses "%s"', (input) => {
    expect(() => readSource(input)).toThrow();
  });

  it('is the same one whether typed, pasted or asked for by a browser', () => {
    expect(readRequest('/%C5%BC/')).toBe(readSource('/ż'));
    expect(readRequest('/old?utm_source=x')).toBe('/old');
    expect(readRequest('//evil.example')).toBeNull();
  });
});

describe('new addresses', () => {
  it.each([
    ['/new?tab=1#top', '/new?tab=1#top'],
    ['https://example.com/new', 'https://example.com/new'],
  ])('reads %s', (input, output) => {
    expect(readTarget(input)).toBe(output);
  });

  it.each(['', 'new', '//evil.example', '/\\evil.example', 'javascript:alert(1)', 'ftp://a.b/c'])(
    'refuses "%s"',
    (input) => {
      expect(() => readTarget(input)).toThrow();
    }
  );
});

describe('the address of an entry', () => {
  it('fills in the pattern', () => {
    expect(addressOf('/{locale}/blog/{slug}', { locale: 'pl', slug: 'kot' })).toBe('/pl/blog/kot');
    expect(addressOf('/{path}', { path: 'docs/intro' })).toBe('/docs/intro');
    expect(addressOf('/{slug}', { slug: 'why?' })).toBe('/why%3F');
  });

  it('is nothing while a part is missing', () => {
    expect(addressOf('/{slug}', { slug: null })).toBeNull();
    expect(addressOf(() => null, {})).toBeNull();
  });
});

describe('chains', () => {
  const find = (edges: Record<string, [string, number]>) => (source: string) =>
    edges[source] && { source, target: edges[source][0], status: edges[source][1] };

  it('end in one jump, permanent only if every step is', async () => {
    const edges = find({ '/b': ['/c', 302], '/c': ['https://example.com/d', 301] });
    expect(await follow({ source: '/a', target: '/b#x', status: 301 }, edges)).toEqual({
      target: 'https://example.com/d',
      status: 302,
      steps: 3,
    });
  });

  it('that go round in circles are found, and blamed on the right redirect', async () => {
    const edges = find({ '/b': ['/c', 301], '/c': ['/b/', 301] });
    const start = { source: '/a', target: '/b', status: 301 };
    expect(await follow(start, edges)).toBeNull();
    expect(await circleFrom(start, edges)).toBeNull();
    expect(await circleFrom({ source: '/c', target: '/b/', status: 301 }, edges)).toEqual([
      '/c',
      '/b',
      '/c',
    ]);
  });
});

describe('CSV', () => {
  it('reads named columns in any order, with semicolons and quotes', () => {
    const { rows, errors } = readCsv(
      '\ufeffTo;From;Type\r\n"/new;1";/old;302\r\n/b;https://example.com/a;\r\n'
    );
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { line: 2, source: '/old', target: '/new;1', status: 302, enabled: true },
      { line: 3, source: '/a', target: '/b', status: 301, enabled: true },
    ]);
  });

  it('reads a file without names', () => {
    expect(readCsv('/a,/b\n/c,/d,308,false').rows).toEqual([
      { line: 1, source: '/a', target: '/b', status: 301, enabled: true },
      { line: 2, source: '/c', target: '/d', status: 301, enabled: false },
    ]);
  });

  it('says which lines are wrong, and keeps the others', () => {
    const { rows, errors } = readCsv('source,target,status\n/a,/b\nx,/b\n\n/a/,/c\n/d,/e,410');
    expect(rows).toHaveLength(1);
    expect(errors.map(({ line }) => line)).toEqual([3, 5, 6]);
    expect(errors[1].message).toContain('line 2');
  });

  it('comes back as it went out', () => {
    const rows = [
      { source: '/a', target: '/b?x=1,2', status: 302, enabled: false },
      { source: '/%C5%BC', target: 'https://example.com/', status: 301, enabled: true },
    ];
    expect(readCsv(writeCsv(rows)).rows.map(({ line: _, ...row }) => row)).toEqual(rows);
  });
});
