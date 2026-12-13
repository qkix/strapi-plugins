import { isTranslatable, parseMarkup } from './markup';

/**
 * How every walker hands text over: give it a segment, get a segment back.
 *
 * Extraction passes a function that takes notes and returns what it was given;
 * writing passes one that looks the translation up. One walk does both jobs, so
 * the two can never disagree about which paragraph is which.
 */
export type Translate = (markup: string) => string;

export interface TextContext {
  translate: Translate;
  encode: (text: string) => string;
}

/** Splits off the whitespace at both ends, which no provider returns reliably. */
export const trimmed = (text: string): [string, string, string] => {
  const start = text.length - text.trimStart().length;
  const end = text.trimEnd().length;
  return start >= end
    ? [text, '', '']
    : [text.slice(0, start), text.slice(start, end), text.slice(end)];
};

/**
 * An address rather than a sentence: a url, a path, an anchor, an email.
 *
 * Strapi has no url type, so a link's `href` is a string field like any other
 * and nothing in the schema tells it from a title. Translating one breaks the
 * link without anybody seeing it happen.
 */
const ADDRESS =
  /^(?:[a-z][a-z\d+.-]*:\S+|www\.\S+|\.{0,2}\/\S*|[#?]\S+|[^\s@]+@[^\s@]+\.[^\s@]+)$/i;

/** A plain string field, one segment per line. */
export const translatePlain = (text: string, { translate, encode }: TextContext): string =>
  text
    .split(/(\r?\n)/)
    .map((line) => {
      const [before, core, after] = trimmed(line);
      const markup = encode(core);
      if (ADDRESS.test(core) || !isTranslatable(markup)) return line;

      const translated = translate(markup);
      if (translated === markup) return line;

      const body = parseMarkup(translated)
        .map((node) => ('value' in node ? node.value : ''))
        .join('');
      return before + body + after;
    })
    .join('');
