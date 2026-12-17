import {
  createEditor,
  Editor,
  Element,
  type Descendant,
  type Path,
} from 'slate';
import { describe, expect, it } from 'vitest';

import { insertLink } from '../utils/links';
import type { CustomElement } from '../utils/types';
import { withLinks } from './withLinks';

const paragraph = (text: string): CustomElement =>
  ({
    type: 'paragraph',
    children: [{ type: 'text', text }],
  }) as unknown as CustomElement;

const linkPaths = (editor: Editor): Path[] =>
  Array.from(
    Editor.nodes(editor, {
      at: [],
      match: (node) =>
        Element.isElement(node) && 'type' in node && node.type === 'link',
    })
  ).map(([, path]) => path);

const wrapInLink = (text: string, anchor: number, focus: number) => {
  const editor = withLinks(createEditor()) as ReturnType<typeof withLinks> &
    Editor;
  editor.children = [paragraph(text)] as Descendant[];
  editor.selection = {
    anchor: { path: [0, 0], offset: anchor },
    focus: { path: [0, 0], offset: focus },
  };
  insertLink(editor, { url: '' });
  return editor;
};

describe('withLinks', () => {
  // The link popover opens only when its path equals lastInsertedLinkPath.
  it.each([
    ['at the start of the paragraph', 0, 4],
    ['in the middle of the paragraph', 5, 9],
    ['at the end of the paragraph', 10, 14],
    ['covering the whole paragraph', 0, 14],
  ])('records the final path of a link wrapped %s', (_, anchor, focus) => {
    const editor = wrapInLink('open this page', anchor, focus);

    expect(linkPaths(editor)).toHaveLength(1);
    expect(editor.lastInsertedLinkPath).toEqual(linkPaths(editor)[0]);
  });
});

const typeInto = (text: string) => {
  const editor = withLinks(createEditor()) as ReturnType<typeof withLinks> &
    Editor;
  editor.children = [paragraph('')] as Descendant[];
  editor.selection = {
    anchor: { path: [0, 0], offset: 0 },
    focus: { path: [0, 0], offset: 0 },
  };
  for (const char of text) editor.insertText(char);
  return editor;
};

const linkUrls = (editor: Editor) =>
  linkPaths(editor).map((path) => (Editor.node(editor, path)[0] as any).url);

describe('withLinks typing', () => {
  it('keeps typing into an address until a space ends it', () => {
    const editor = typeInto('http://ab');

    expect(linkPaths(editor)).toHaveLength(0);
    expect(Editor.string(editor, [])).toBe('http://ab');
  });

  it('links the whole address once a space follows it', () => {
    const editor = typeInto('see http://ab.com and');

    expect(linkUrls(editor)).toEqual(['http://ab.com']);
    expect(Editor.string(editor, [])).toBe('see http://ab.com and');
    // Typing after the link must not open its popover.
    expect(editor.lastInsertedLinkPath).toBeNull();
  });

  // Issue 234: typing after a link whose text is its address used to
  // select a range inside the empty text node after the link.
  it('types after an existing link without linking it again', () => {
    const editor = typeInto('http://ab');
    editor.insertText(' ');
    editor.insertText('c');

    expect(linkUrls(editor)).toEqual(['http://ab']);
    expect(Editor.string(editor, [])).toBe('http://ab c');
    const { anchor } = editor.selection!;
    expect(anchor.offset).toBeLessThanOrEqual(
      Editor.string(editor, anchor.path).length
    );
  });

  it('types after a link with no space in between', () => {
    const editor = withLinks(createEditor()) as ReturnType<typeof withLinks> &
      Editor;
    editor.children = [
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: '' },
          {
            type: 'link',
            url: 'http://a',
            children: [{ type: 'text', text: 'http://a' }],
          },
          { type: 'text', text: '' },
        ],
      },
    ] as unknown as Descendant[];
    editor.selection = {
      anchor: { path: [0, 2], offset: 0 },
      focus: { path: [0, 2], offset: 0 },
    };
    editor.insertText('x');
    editor.insertText(' ');

    expect(linkUrls(editor)).toEqual(['http://a']);
    expect(Editor.string(editor, [0, 2])).toBe('x ');
  });
});
