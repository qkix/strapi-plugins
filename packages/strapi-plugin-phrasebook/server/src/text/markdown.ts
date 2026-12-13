import { isTranslatable, parseMarkup } from './markup';
import type { MarkupNode } from './markup';
import { trimmed } from './plain';
import type { TextContext } from './plain';

/**
 * Rich text, which in Strapi is a string holding markdown, HTML, or both.
 *
 * It is never parsed into a tree and printed again. Printing is where
 * formatting changes - `*` becomes `_`, a table is re-aligned, an HTML document
 * comes back as markdown. Instead the prose is lifted out of the original
 * string, and every character around it stays exactly where it was.
 */

/** Whole regions that hold no prose, whatever they contain. */
const OPAQUE =
  /(^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\2[`~]*[ \t]*$|(?![\s\S]))|<!--[\s\S]*?-->|<(script|style|pre)\b[\s\S]*?<\/\3\s*>)/gim;

const BLOCK_TAG =
  /(<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>)/i;

/** What opens a line in markdown: a quote, a heading, a list item, a checkbox. */
const LINE_MARKER = /^(?:[ \t]*(?:>|#{1,6}[ \t]|[-*+][ \t]|\d+[.)][ \t]))+(?:\[[ xX]\][ \t])?/;

const LINK_DEFINITION = /^[ \t]*\[[^\]]+\]:[ \t]*\S+/;

const VOID_TAGS = new Set(['area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'source', 'wbr']);

/** What a tag stands for, so the original characters can be put back. */
type Original = { open: string; close: string; emphasis?: boolean } | string;

const URL_PART = String.raw`\((?:[^()\s]|\([^()\s]*\))*(?:[ \t]+(?:"[^"]*"|'[^']*'))?[ \t]*\)`;

const INLINE = new RegExp(
  [
    String.raw`(?<escape>\\[^\w\s])`,
    String.raw`(?<code>(?<tick>\x60+)(?!\x60)[\s\S]*?(?<!\x60)\k<tick>(?!\x60))`,
    String.raw`(?<auto><(?:https?:|mailto:)[^>\s]+>|https?:\/\/[^\s<>()]+)`,
    String.raw`(?<tag><\/?[a-zA-Z][^>]*>)`,
    String.raw`(?<link>(?<linkOpen>!?\[)(?<linkText>(?:[^\[\]]|!?\[[^\[\]]*\]${URL_PART})*)(?<linkClose>\]${URL_PART}))`,
    String.raw`(?<strong>(?<mark>\*\*|__|~~)(?=\S)(?<strongText>[\s\S]*?\S)\k<mark>)`,
    String.raw`(?<em>(?<![\p{L}\p{N}_*])(?<emMark>[*_])(?![\s*_])(?<emText>(?:(?!\k<emMark>)[\s\S])*?[^\s*_])\k<emMark>(?![\p{L}\p{N}_*]))`,
    String.raw`(?<entity>&(?:[a-zA-Z]+|#\d+|#x[\da-fA-F]+);)`,
    String.raw`(?<newline>[ \t]*\r?\n[ \t]*)`,
  ].join('|'),
  'gu'
);

/** Where the element opened at `from` closes, allowing for its own kind inside. */
const findClosingTag = (text: string, name: string, from: number): [number, number] | null => {
  const tags = new RegExp(String.raw`<(\/?)${name}\b[^>]*>`, 'gi');
  tags.lastIndex = from;
  let depth = 1;

  for (let match = tags.exec(text); match; match = tags.exec(text)) {
    if (match[1]) depth -= 1;
    else if (!match[0].endsWith('/>')) depth += 1;
    if (depth === 0) return [match.index, tags.lastIndex];
  }
  return null;
};

const encodeInline = (
  text: string,
  encode: (text: string) => string,
  originals: Original[]
): string => {
  const keep = (raw: string): string => `<x id="${originals.push(raw)}"/>`;
  const wrap = (open: string, inner: string, close: string, emphasis = false): string => {
    const id = originals.push({ open, close, emphasis });
    return `<g id="${id}">${encodeInline(inner, encode, originals)}</g>`;
  };

  const pattern = new RegExp(INLINE.source, INLINE.flags);
  let out = '';
  let at = 0;

  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    out += encode(text.slice(at, match.index));
    at = pattern.lastIndex;
    const found = match.groups as Record<string, string | undefined>;

    if (found.link) {
      out += wrap(found.linkOpen!, found.linkText!, found.linkClose!);
    } else if (found.strong) {
      out += wrap(found.mark!, found.strongText!, found.mark!, true);
    } else if (found.em) {
      out += wrap(found.emMark!, found.emText!, found.emMark!, true);
    } else if (found.tag) {
      const name = found.tag.match(/^<([a-zA-Z][\w-]*)/)?.[1].toLowerCase();
      const closing =
        name && !VOID_TAGS.has(name) && !found.tag.endsWith('/>')
          ? findClosingTag(text, name, at)
          : null;

      if (closing) {
        out += wrap(found.tag, text.slice(at, closing[0]), text.slice(...closing));
        at = closing[1];
        pattern.lastIndex = at;
      } else {
        out += keep(found.tag);
      }
    } else {
      out += keep(match[0]);
    }
  }

  return out + encode(text.slice(at));
};

const decodeInline = (nodes: MarkupNode[], originals: Original[]): string =>
  nodes
    .map((node) => {
      if ('value' in node) return node.value;

      const original = originals[node.id - 1];
      if (node.type === 'x') return original as string;

      const { open, close, emphasis } = original as Exclude<Original, string>;
      const inner = decodeInline(node.children, originals);
      if (!emphasis) return open + inner + close;

      // `** word**` is not bold in markdown, so a space that drifted inside the
      // markers has to go back out.
      const [before, core, after] = trimmed(inner);
      return core ? before + open + core + close + after : inner;
    })
    .join('');

const translateRun = (text: string, context: TextContext): string => {
  const [before, core, after] = trimmed(text);
  const originals: Original[] = [];
  const markup = encodeInline(core, context.encode, originals);
  if (!isTranslatable(markup)) return text;

  const translated = context.translate(markup);
  return translated === markup
    ? text
    : before + decodeInline(parseMarkup(translated), originals) + after;
};

/** Splits at block-level HTML, so one line of CKEditor output is not one segment. */
const translateHtmlBlocks = (text: string, context: TextContext): string =>
  text
    .split(BLOCK_TAG)
    .map((part, index) => (index % 2 ? part : translateRun(part, context)))
    .join('');

const translateTableRow = (line: string, context: TextContext): string =>
  line
    .split(/((?<!\\)\|)/)
    .map((cell, index) => (index % 2 ? cell : translateRun(cell, context)))
    .join('');

const translateProse = (text: string, context: TextContext): string => {
  const out: string[] = [];
  let paragraph = '';

  const flush = () => {
    if (paragraph) out.push(translateHtmlBlocks(paragraph, context));
    paragraph = '';
  };

  for (const line of text.split(/(?<=\n)/)) {
    const marker = line.match(LINE_MARKER)?.[0];

    if (line.trim() === '' || LINK_DEFINITION.test(line)) {
      flush();
      out.push(line);
    } else if (/^[ \t]*\|/.test(line)) {
      flush();
      out.push(translateTableRow(line, context));
    } else if (marker) {
      flush();
      out.push(marker);
      paragraph = line.slice(marker.length);
    } else {
      // A hard-wrapped paragraph is one thought, not one per line.
      paragraph += line;
    }
  }

  flush();
  return out.join('');
};

export const translateMarkdown = (text: string, context: TextContext): string => {
  let out = '';
  let at = 0;

  for (const match of text.matchAll(OPAQUE)) {
    out += translateProse(text.slice(at, match.index), context) + match[0];
    at = match.index + match[0].length;
  }

  return out + translateProse(text.slice(at), context);
};
