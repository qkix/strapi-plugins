import { isTranslatable, MarkupError, parseMarkup } from './markup';
import type { MarkupNode } from './markup';
import { translatePlain, trimmed } from './plain';
import type { TextContext } from './plain';

/**
 * Strapi Blocks and Better Blocks, which share a document format.
 *
 * A paragraph goes out as one segment, with its formatting and links as tags,
 * and comes back as the same nodes in whatever order the new sentence needs.
 */

type Node = Record<string, any>;

/** Blocks whose text is not prose: translating a code sample breaks it. */
const UNTRANSLATED = new Set(['code', 'math', 'diagram', 'horizontal-line']);

/**
 * Text that lives in an attribute rather than in children.
 *
 * Listed by name because most attributes are not text. An unknown block - one
 * another package registered - keeps all of its attributes as they are.
 */
const TEXT_ATTRIBUTES: Record<string, string[]> = {
  image: ['caption', 'image.alternativeText'],
  callout: ['title'],
  details: ['summary'],
  button: ['label', 'link.ariaLabel'],
  'social-embed': ['caption'],
  audio: ['title', 'caption'],
  embed: ['title', 'caption'],
  video: ['title', 'caption'],
};

type Original =
  | { kind: 'leaf'; marks: Node }
  | { kind: 'link'; node: Node }
  | { kind: 'keep'; node: Node }
  | 'break';

const isText = (node: Node): boolean => typeof node?.text === 'string';

const marksOf = ({ type: _type, text: _text, ...marks }: Node): Node => marks;

const leaf = (text: string, marks: Node): Node => ({ type: 'text', text, ...marks });

/**
 * The formatting a run has when nothing says otherwise.
 *
 * A paragraph that is bold from end to end needs no tags: the whole of it is
 * one leaf, and the translation simply takes its marks.
 */
const baseMarks = (children: Node[]): Node => {
  const spoken = children.filter((child) => !isText(child) || child.text !== '');
  return spoken.length === 1 && isText(spoken[0]) && !spoken[0].code ? marksOf(spoken[0]) : {};
};

const encodeChildren = (
  children: Node[],
  encode: (text: string) => string,
  originals: Original[]
): string => {
  const base = JSON.stringify(baseMarks(children));

  const encodeText = (text: string): string =>
    text
      .split('\n')
      .map(encode)
      .reduce((out, line) => `${out}<x id="${originals.push('break')}"/>${line}`);

  return children
    .map((child) => {
      if (isText(child) && !child.code) {
        const marks = marksOf(child);
        if (child.text === '') return '';
        if (JSON.stringify(marks) === base || Object.keys(marks).length === 0) {
          return encodeText(child.text);
        }
        const id = originals.push({ kind: 'leaf', marks });
        return `<g id="${id}">${encodeText(child.text)}</g>`;
      }
      if (child.type === 'link') {
        const id = originals.push({ kind: 'link', node: child });
        return `<g id="${id}">${encodeChildren(child.children ?? [], encode, originals)}</g>`;
      }
      // Inline code, inline maths, and anything this package does not know.
      return isText(child) && child.text === ''
        ? ''
        : `<x id="${originals.push({ kind: 'keep', node: child })}"/>`;
    })
    .join('');
};

const decodeChildren = (nodes: MarkupNode[], source: Node[], originals: Original[]): Node[] => {
  const base = baseMarks(source);
  const out: Node[] = [];

  const pushText = (text: string, marks: Node) => {
    const last = out.at(-1);
    if (last && isText(last) && JSON.stringify(marksOf(last)) === JSON.stringify(marks)) {
      last.text += text;
    } else if (text) {
      out.push(leaf(text, marks));
    }
  };

  const walk = (children: MarkupNode[], marks: Node) => {
    for (const node of children) {
      if ('value' in node) {
        pushText(node.value, marks);
        continue;
      }

      const original = originals[node.id - 1];
      if (original === 'break') {
        pushText('\n', marks);
      } else if (original.kind === 'keep') {
        out.push({ ...original.node });
      } else if (node.type === 'g' && original.kind === 'leaf') {
        walk(node.children, original.marks);
      } else if (node.type === 'g' && original.kind === 'link') {
        out.push({
          ...original.node,
          children: decodeChildren(node.children, original.node.children ?? [], originals),
        });
      } else {
        throw new MarkupError(`tag ${node.id} is not what it was`);
      }
    }
  };

  walk(nodes, base);

  // The editor keeps a text leaf on both sides of an inline element, because a
  // cursor has to be able to stand there. Documents it saved have them too.
  const padded: Node[] = [];
  out.forEach((node, index) => {
    if (!isText(node) && !isText(padded.at(-1) ?? {})) padded.push(leaf('', {}));
    padded.push(node);
    if (!isText(node) && index === out.length - 1) padded.push(leaf('', {}));
  });
  return padded.length > 0 ? padded : [leaf('', {})];
};

const translateChildren = (children: Node[], context: TextContext): Node[] => {
  const originals: Original[] = [];
  const [before, core, after] = trimmed(encodeChildren(children, context.encode, originals));
  if (!isTranslatable(core)) return children;

  const translated = context.translate(core);
  return translated === core
    ? children
    : decodeChildren(parseMarkup(before + translated + after), children, originals);
};

const translateAttributes = (node: Node, context: TextContext): Node => {
  const out = { ...node };

  for (const path of TEXT_ATTRIBUTES[node.type] ?? []) {
    const [key, nested] = path.split('.');
    if (nested) {
      if (typeof out[key]?.[nested] === 'string') {
        out[key] = { ...out[key], [nested]: translatePlain(out[key][nested], context) };
      }
    } else if (typeof out[key] === 'string') {
      out[key] = translatePlain(out[key], context);
    }
  }

  return out;
};

export const translateBlocks = (nodes: unknown, context: TextContext): unknown => {
  if (!Array.isArray(nodes)) return nodes;

  return nodes.map((node: Node) => {
    if (!node || typeof node !== 'object' || UNTRANSLATED.has(node.type)) return node;

    const out = translateAttributes(node, context);
    if (Array.isArray(node.children)) {
      const inline = node.children.some((child: Node) => isText(child) || child?.type === 'link');
      out.children = inline
        ? translateChildren(node.children, context)
        : translateBlocks(node.children, context);
    }
    return out;
  });
};
