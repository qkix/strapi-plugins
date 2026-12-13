/**
 * The only thing a translation provider ever sees.
 *
 * A segment is one run of prose - a title, a paragraph, a table cell - with
 * whatever is not prose replaced by numbered tags:
 *
 *   <g id="1">bold words</g>   formatting or a link around translatable text
 *   <x id="2"/>                something to carry across untouched
 *   <k>Strapi</k>              a term that must not be translated
 *
 * Sending the whole sentence is what keeps "a **very** bad idea" from being
 * translated as three fragments. Sending tags instead of the document is what
 * makes the answer checkable: either every tag came back, or it is an error.
 */

export type MarkupNode =
  { type: 'text' | 'k'; value: string } | { type: 'x'; id: number } | GroupNode;

export interface GroupNode {
  type: 'g';
  id: number;
  children: MarkupNode[];
}

export class MarkupError extends Error {}

// Control characters are not legal in XML, and DeepL parses it strictly.
// eslint-disable-next-line no-control-regex
const ILLEGAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

export const escapeText = (text: string): string =>
  text.replace(ILLEGAL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

const unescapeText = (text: string): string =>
  text.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ENTITIES[name]);

const hasLetters = (text: string): boolean => /\p{L}/u.test(text);

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Encodes plain text, fencing off the terms that must survive as they are. */
export const createEncoder = (glossary: string[]): ((text: string) => string) => {
  const terms = glossary
    .map((term) => term.trim())
    .filter(Boolean)
    // Longest first, or "Better Blocks" would be cut short by "Better".
    .sort((a, b) => b.length - a.length);

  if (terms.length === 0) return escapeText;

  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(${terms.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`,
    'gu'
  );

  return (text) =>
    text
      .split(pattern)
      .map((part, index) => (index % 2 ? `<k>${escapeText(part)}</k>` : escapeText(part)))
      .join('');
};

export const parseMarkup = (markup: string): MarkupNode[] => {
  const root: MarkupNode[] = [];
  const stack: GroupNode[] = [];
  let term: string | null = null;

  for (const part of markup.split(/(<[^>]*>)/)) {
    if (part === '') continue;
    const siblings = stack.at(-1)?.children ?? root;

    if (!part.startsWith('<')) {
      const value = unescapeText(part);
      if (term === null) siblings.push({ type: 'text', value });
      else term += value;
      continue;
    }

    const open = part.match(/^<g id="(\d+)"\s*>$/);
    const single = part.match(/^<x id="(\d+)"\s*\/?>$/);

    if (term !== null && part !== '</k>') {
      throw new MarkupError('a tag inside a protected term');
    } else if (open) {
      const group: GroupNode = { type: 'g', id: Number(open[1]), children: [] };
      siblings.push(group);
      stack.push(group);
    } else if (part === '</g>') {
      if (!stack.pop()) throw new MarkupError('a closing tag without an opening one');
    } else if (single) {
      siblings.push({ type: 'x', id: Number(single[1]) });
    } else if (part === '</x>') {
      // `<x id="1"></x>` is the same element spelled out; providers do this.
      if (siblings.at(-1)?.type !== 'x') throw new MarkupError('a stray </x>');
    } else if (part === '<k>') {
      term = '';
    } else if (part === '</k>') {
      if (term === null) throw new MarkupError('a closing tag without an opening one');
      siblings.push({ type: 'k', value: term });
      term = null;
    } else {
      throw new MarkupError(`an unexpected tag ${part}`);
    }
  }

  if (stack.length > 0 || term !== null) throw new MarkupError('a tag that never closes');
  return root;
};

/** What a person would read: the segment with its tags gone. */
export const toPlainText = (markup: string): string => {
  const read = (nodes: MarkupNode[]): string =>
    nodes
      .map((node) => {
        if (node.type === 'g') return read(node.children);
        return node.type === 'x' ? ' ' : node.value;
      })
      .join('');

  return read(parseMarkup(markup)).replace(/ {2,}/g, ' ').trim();
};

/** Whether there is anything here worth paying a translator for. */
export const isTranslatable = (markup: string): boolean => {
  const read = (nodes: MarkupNode[]): boolean =>
    nodes.some((node) =>
      node.type === 'g' ? read(node.children) : node.type === 'text' && hasLetters(node.value)
    );

  return read(parseMarkup(markup));
};

interface Inventory {
  /** Tag id to the id of the group around it, 0 at the top. */
  groups: Map<number, number>;
  singles: Map<number, number>;
  terms: Set<string>;
}

const takeInventory = (markup: string): Inventory => {
  const found: Inventory = { groups: new Map(), singles: new Map(), terms: new Set() };

  const walk = (nodes: MarkupNode[], parent: number) => {
    for (const node of nodes) {
      if (node.type === 'k') found.terms.add(node.value);
      if (node.type === 'x') {
        if (found.singles.has(node.id)) throw new MarkupError(`tag ${node.id} twice`);
        found.singles.set(node.id, parent);
      }
      if (node.type === 'g') {
        // A group may come back in two pieces when the word order changes, as
        // long as both pieces sit where the original did.
        const before = found.groups.get(node.id);
        if (before !== undefined && before !== parent) {
          throw new MarkupError(`tag ${node.id} in two places`);
        }
        found.groups.set(node.id, parent);
        walk(node.children, node.id);
      }
    }
  };

  walk(parseMarkup(markup), 0);
  return found;
};

const sameMap = (a: Map<number, number>, b: Map<number, number>): boolean =>
  a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

/**
 * Throws unless the translation can be put back where the original was.
 *
 * Every tag, in the same nesting, and every protected term. A lost link or a
 * dropped image is worth failing over: the editor would not notice it, and a
 * plugin that silently loses content is the thing this one exists to replace.
 */
export const assertSameMarkup = (source: string, translation: string): void => {
  const before = takeInventory(source);
  const after = takeInventory(translation);

  if (!sameMap(before.groups, after.groups) || !sameMap(before.singles, after.singles)) {
    throw new MarkupError('the formatting did not come back intact');
  }
  if (
    before.terms.size !== after.terms.size ||
    [...before.terms].some((term) => !after.terms.has(term))
  ) {
    throw new MarkupError('a protected term was changed');
  }
  if (toPlainText(translation) === '') {
    throw new MarkupError('the translation is empty');
  }
};
