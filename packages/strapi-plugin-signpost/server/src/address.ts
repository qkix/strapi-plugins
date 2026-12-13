import { createHash } from 'node:crypto';

import type { Address } from './types';

/** Never requested. It stands in for the site, whose domain we do not know. */
const SITE = 'http://signpost.invalid';

const MAX_LENGTH = 2048;

export class AddressError extends Error {}

/**
 * One spelling for each path, so that what was typed, what a browser asks for
 * and what is stored can be compared: percent-encoded, and without the slash at
 * the end. Frameworks disagree about that slash, and editors should not have to
 * know.
 */
const canonical = (pathname: string): string =>
  pathname.replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase()).replace(/(?<=.)\/+$/, '');

/** Null for anything that leaves the site, including `//evil.example` and `/\evil.example`. */
const parsePath = (text: string): URL | null => {
  if (!text.startsWith('/') || !URL.canParse(text, SITE)) return null;
  const url = new URL(text, SITE);
  return url.origin === SITE ? url : null;
};

const parseUrl = (text: string): URL | null =>
  /^https?:\/\//i.test(text) && URL.canParse(text) ? new URL(text) : null;

const checkLength = (text: string): string => {
  if (text.length > MAX_LENGTH) throw new AddressError('This address is too long.');
  return text;
};

/**
 * The address that moved. A full URL is accepted for its path, because that is
 * what gets copied from a browser and what search consoles export.
 */
export const readSource = (input: string): string => {
  const text = input.trim();
  if (!text) throw new AddressError('Enter the old address.');
  const url = parsePath(text) ?? parseUrl(text);
  if (!url) throw new AddressError('Enter a path that starts with /, for example /old-page.');
  if (url.search || url.hash) {
    throw new AddressError('Leave out the part from ? or #. Redirects work on the path alone.');
  }
  return checkLength(canonical(url.pathname));
};

/** Where it went: a path on the same site, or a full URL anywhere. */
export const readTarget = (input: string): string => {
  const text = input.trim();
  if (!text) throw new AddressError('Enter the new address.');
  const path = parsePath(text);
  if (path) return checkLength(`${path.pathname}${path.search}${path.hash}`);
  const url = parseUrl(text);
  if (url) return checkLength(url.href);
  throw new AddressError(
    'Enter a path that starts with /, or a full address that starts with https://.'
  );
};

/** The path a visitor asked for. Null when it is not one. */
export const readRequest = (path: string): string | null => {
  const url = path.length > MAX_LENGTH ? null : parsePath(path);
  return url && canonical(url.pathname);
};

/** The path a redirect leads to, if it stays on the site. */
export const pathOfTarget = (target: string): string | null => {
  const url = parsePath(target);
  return url && canonical(url.pathname);
};

/**
 * Addresses can be longer than a database will index, and MySQL would take /A
 * and /a for the same one. Neither is true of their hashes.
 */
export const hashOf = (source: string): string => createHash('sha256').update(source).digest('hex');

/** Names between braces: `/blog/{slug}` has one. */
export const placeholdersIn = (pattern: string): string[] =>
  [...pattern.matchAll(/\{([^{}]+)\}/g)].map(([, name]) => name);

/**
 * The address of an entry, or null when it has none - an empty slug, or a
 * function that says so.
 */
export const addressOf = (address: Address, entry: any): string | null => {
  if (typeof address === 'function') {
    const path = address(entry);
    return path ? readSource(path) : null;
  }

  let complete = true;
  const path = address.replace(/\{([^{}]+)\}/g, (_, name) => {
    const value = entry[name];
    if (value === null || value === undefined || value === '') complete = false;
    // A slash may be meant. These three would end the path or bend it.
    return String(value ?? '').replace(/[?#%]/g, encodeURIComponent);
  });
  return complete ? readSource(path) : null;
};
