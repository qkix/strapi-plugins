import { textOf } from './paths';
import { isSeoComponent } from './seo';
import type { Components, Data, Schema } from './types';

export interface Heading {
  level: number;
  text: string;
  /** The field it is in. Levels only follow one another within a field. */
  field: string;
}

export interface Image {
  name: string;
  alt: string;
  field: string;
}

/** What the page is made of, whichever fields it is spread over. */
export interface Content {
  headings: Heading[];
  images: Image[];
  paragraphs: string[];
}

/** A hand-written schema can nest components in a circle. */
const MAX_DEPTH = 10;

const fileName = (url: unknown): string => {
  const last = textOf(url).split(/[?#]/)[0].split('/').pop() ?? '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

const decode = (text: string): string =>
  text.replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|(\w+));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

/** The words of a piece of markdown or HTML, without the marks around them. */
const plain = (source: string): string =>
  textOf(
    decode(
      source
        .replace(/<[^>]*>/g, ' ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/(\*\*|__|~~|`)/g, '')
        .replace(/(^|\W)[*_](\S(?:[^*_]*\S)?)[*_](?=\W|$)/g, '$1$2')
    )
  ).replace(/ ([.,;:!?])/g, '$1');

const attributeOf = (tag: string, name: string): string | null => {
  const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return match ? decode(match[1] ?? match[2] ?? match[3]) : null;
};

/** Markdown, the HTML inside it, and the HTML that editors like CKEditor store. */
export const readRichText = (source: string, field: string, into: Content): void => {
  // An example of a heading inside a code block is not a heading of the page.
  const text = source
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|$(?![\s\S]))/gm, '\n')
    .replace(/<pre\b[\s\S]*?<\/pre>/gi, '\n')
    .replace(/(`+)(?!`)[^\n]*?[^`]\1(?!`)/g, (code) => code.replace(/[<>![\]#]/g, ' '));

  for (const [, marks, markdown, level, html] of text.matchAll(
    /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$|<h([1-6])\b[^>]*>([\s\S]*?)<\/h\3>/gim
  )) {
    into.headings.push({
      level: marks ? marks.length : Number(level),
      text: plain((marks ? markdown : html) ?? ''),
      field,
    });
  }

  for (const [tag, alt, url] of text.matchAll(
    /!\[([^\]]*)\]\(\s*<?([^)\s>]*)>?[^)]*\)|<img\b(?:"[^"]*"|'[^']*'|[^"'>])*>/gi
  )) {
    into.images.push(
      tag.startsWith('!')
        ? { alt: textOf(alt), name: fileName(url), field }
        : {
            alt: textOf(attributeOf(tag, 'alt')),
            name: fileName(attributeOf(tag, 'src')),
            field,
          }
    );
  }

  const isBlockHtml = /<p\b/i.test(text);
  const pieces = isBlockHtml
    ? [...text.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(([, inner]) => inner)
    : text.split(/\n\s*\n/).filter((piece) => !/^\s*(#|[-*+] |\d+[.)] |>|\||<h[1-6])/i.test(piece));
  into.paragraphs.push(...pieces.map(plain).filter(Boolean));
};

const inlineText = (nodes: unknown): string =>
  Array.isArray(nodes)
    ? nodes
        .map((node) => (typeof node?.text === 'string' ? node.text : inlineText(node?.children)))
        .join('')
    : '';

/** Strapi's Blocks and Better Blocks, which share a shape. Blocks nest in callouts and details. */
export const readBlocks = (nodes: Data[], field: string, into: Content): void => {
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'heading') {
      into.headings.push({
        level: Number(node.level) || 1,
        text: textOf(inlineText(node.children)),
        field,
      });
    } else if (node.type === 'image') {
      into.images.push({
        alt: textOf(node.image?.alternativeText),
        name: textOf(node.image?.name) || fileName(node.image?.url),
        field,
      });
    } else if (node.type === 'paragraph') {
      const text = textOf(inlineText(node.children));
      if (text) into.paragraphs.push(text);
    } else if (node.type !== 'code' && Array.isArray(node.children)) {
      readBlocks(node.children, field, into);
    }
  }
};

const isBlocks = (value: unknown): value is Data[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((node) => typeof node?.type === 'string' && Array.isArray(node.children));

const readMedia = (value: unknown, field: string, into: Content): void => {
  for (const file of [value ?? []].flat() as Data[]) {
    if (!String(file?.mime ?? '').startsWith('image/')) continue;
    into.images.push({
      alt: textOf(file.alternativeText),
      name: textOf(file.name) || fileName(file.url),
      field,
    });
  }
};

const readFields = (
  values: Data | null | undefined,
  schema: Schema | undefined,
  components: Components,
  into: Content,
  field: string,
  depth: number
): void => {
  if (!values || !schema || depth > MAX_DEPTH) return;

  for (const [name, attribute] of Object.entries(schema.attributes)) {
    const value = values[name];
    if (value === null || value === undefined) continue;
    // Named after the field of the entry: that is where people scroll to.
    const top = field || name;

    if (attribute.type === 'component') {
      const component = components[attribute.component!];
      if (isSeoComponent(component)) continue;
      for (const item of [value].flat()) {
        readFields(item, component, components, into, top, depth + 1);
      }
    } else if (attribute.type === 'dynamiczone') {
      for (const item of Array.isArray(value) ? value : []) {
        const component = components[item?.__component];
        if (!isSeoComponent(component)) {
          readFields(item, component, components, into, top, depth + 1);
        }
      }
    } else if (attribute.type === 'media') {
      readMedia(value, top, into);
    } else if (attribute.type === 'richtext') {
      if (typeof value === 'string') readRichText(value, top, into);
    } else if (attribute.type === 'text') {
      if (textOf(value)) into.paragraphs.push(textOf(value));
    } else if (['blocks', 'json', 'customField'].includes(attribute.type)) {
      if (isBlocks(value)) readBlocks(value, top, into);
    }
  }
};

export const readContent = (values: Data, schema: Schema, components: Components): Content => {
  const content: Content = { headings: [], images: [], paragraphs: [] };
  readFields(values, schema, components, content, '', 0);
  return content;
};
