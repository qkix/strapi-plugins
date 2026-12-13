/**
 * A translation that is easy to check: the same words, shouted.
 *
 * Upper case rather than a prefix, because it touches every word - so text that
 * should have been protected shows up at once.
 */
export const shout = (markup: string): string =>
  markup
    .split(/(<k>.*?<\/k>|<[^>]*>|&\w+;)/)
    .map((part, index) => (index % 2 ? part : part.toUpperCase()))
    .join('');
