import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { translateBlocks } from '../server/src/text/blocks';
import { translateMarkdown } from '../server/src/text/markdown';
import { assertSameMarkup, createEncoder, parseMarkup } from '../server/src/text/markup';
import type { MarkupNode } from '../server/src/text/markup';
import { translatePlain } from '../server/src/text/plain';
import type { TextContext } from '../server/src/text/plain';
import { shout } from './fake-translation';

const collect = (glossary: string[] = []) => {
  const segments: string[] = [];
  const context: TextContext = {
    encode: createEncoder(glossary),
    translate: (markup) => {
      segments.push(markup);
      return shout(markup);
    },
  };
  return { segments, context };
};

const markdown = (text: string, glossary?: string[]) => {
  const { segments, context } = collect(glossary);
  return { out: translateMarkdown(text, context), segments };
};

const paragraph = (...children: unknown[]) => [{ type: 'paragraph', children }];
const text = (value: string, marks = {}) => ({ type: 'text', text: value, ...marks });

describe('plain text', () => {
  it('keeps the lines and the space around them', () => {
    const { segments, context } = collect();
    expect(translatePlain('  one\n\n two & <three>  \n42', context)).toBe(
      '  ONE\n\n TWO & <THREE>  \n42'
    );
    expect(segments).toEqual(['one', 'two &amp; &lt;three&gt;']);
  });

  it.each(['/new', '../up', '#form?plan=pro', 'https://a.dev/x', 'mailto:a@b.co', 'hi@a.dev'])(
    'does not translate the address %s',
    (address) => {
      const { segments, context } = collect();
      expect(translatePlain(address, context)).toBe(address);
      expect(segments).toEqual([]);
    }
  );

  it('still translates a line that only starts like one', () => {
    const { context } = collect();
    expect(translatePlain('Note: read this', context)).toBe('NOTE: READ THIS');
    expect(translatePlain('/new is here', context)).toBe('/NEW IS HERE');
  });

  it('leaves glossary terms alone, longest match first, whole words only', () => {
    const { segments, context } = collect(['Better', 'Better Blocks', 'C++']);
    expect(translatePlain('use Better Blocks or Betterment in C++', context)).toBe(
      'USE Better Blocks OR BETTERMENT IN C++'
    );
    expect(segments[0]).toContain('<k>Better Blocks</k>');
  });
});

describe('markdown and HTML', () => {
  it.each([
    ['# a title', '# A TITLE'],
    ['a **bold** and *soft* word', 'A **BOLD** AND *SOFT* WORD'],
    ['see [the docs](https://a.dev/b_(c) "t")', 'SEE [THE DOCS](https://a.dev/b_(c) "t")'],
    ['![a cat](/cat.png) here', '![A CAT](/cat.png) HERE'],
    ['run `npm i` now', 'RUN `npm i` NOW'],
    ['- [x] one\n- two', '- [x] ONE\n- TWO'],
    ['> quoted\n> again', '> QUOTED\n> AGAIN'],
    ['| a | b |\n| --- | --- |\n| c | d |', '| A | B |\n| --- | --- |\n| C | D |'],
    ['text\n\n```js\nconst a = 1\n```\n\nmore', 'TEXT\n\n```js\nconst a = 1\n```\n\nMORE'],
    ['go to https://a.dev/x now', 'GO TO https://a.dev/x NOW'],
    ['snake_case_name and 2 * 3 * 4', 'SNAKE_CASE_NAME AND 2 * 3 * 4'],
    ['[id]: https://a.dev/lower', '[id]: https://a.dev/lower'],
    ['a&nbsp;b \\* c', 'A&nbsp;B \\* C'],
    ['one\ntwo  \nthree', 'ONE\nTWO  \nTHREE'],
  ])('translates %j', (input, expected) => {
    expect(markdown(input).out).toBe(expected);
  });

  it('keeps HTML as HTML', () => {
    const html =
      '<h2 class="a">title</h2><p>some <strong>bold <em>and</em></strong> text<br>next</p>' +
      '<figure><img src="/a.png" alt="x"></figure><!-- note --><pre>code here</pre>';
    const { out, segments } = markdown(html);
    expect(out).toBe(
      '<h2 class="a">TITLE</h2><p>SOME <strong>BOLD <em>AND</em></strong> TEXT<br>NEXT</p>' +
        '<figure><img src="/a.png" alt="x"></figure><!-- note --><pre>code here</pre>'
    );
    expect(segments).toHaveLength(3);
  });

  it('sends a hard-wrapped paragraph as one segment', () => {
    expect(markdown('one thought\nover two lines').segments).toHaveLength(1);
  });

  it('puts a space that drifted into the markers back outside', () => {
    const context: TextContext = {
      encode: createEncoder([]),
      translate: () => 'a<g id="1"> b </g>c',
    };
    expect(translateMarkdown('x **y** z', context)).toBe('a **b** c');
  });
});

describe('blocks', () => {
  const blocks = (nodes: unknown, glossary?: string[]) => {
    const { segments, context } = collect(glossary);
    return { out: translateBlocks(nodes, context) as any, segments };
  };

  it('sends a formatted paragraph as one segment and restores the marks', () => {
    const { out, segments } = blocks(
      paragraph(text('a '), text('very', { bold: true, color: '#f00' }), text(' bad idea'))
    );
    expect(segments).toEqual(['a <g id="1">very</g> bad idea']);
    expect(out).toEqual(
      paragraph(text('A '), text('VERY', { bold: true, color: '#f00' }), text(' BAD IDEA'))
    );
  });

  it('needs no tags when the whole paragraph has one format', () => {
    const { out, segments } = blocks(paragraph(text('all bold', { bold: true })));
    expect(segments).toEqual(['all bold']);
    expect(out).toEqual(paragraph(text('ALL BOLD', { bold: true })));
  });

  it('follows a new word order', () => {
    const link = { type: 'link', url: '/x', children: [text('docs')] };
    const context: TextContext = {
      encode: createEncoder([]),
      translate: () => '<g id="1">dokumentacja</g> to <x id="2"/>',
    };
    const nodes = paragraph(text('see '), link, text(' or '), text('npm', { code: true }));
    expect(translateBlocks(nodes, context)).toEqual(
      paragraph(
        text(''),
        { ...link, children: [text('dokumentacja')] },
        text(' to '),
        text('npm', { code: true })
      )
    );
  });

  it('keeps soft line breaks, inline maths and edge spaces', () => {
    const math = { type: 'math', format: 'inline', value: 'x^2', children: [text('')] };
    const nodes = paragraph(text('one\ntwo '), math, text(' end '));
    expect(blocks(nodes).out).toEqual(paragraph(text('ONE\nTWO '), math, text(' END ')));
  });

  it('translates captions and labels, and leaves code, urls and unknown blocks', () => {
    const { out } = blocks([
      {
        type: 'image',
        image: { url: '/a.png', alternativeText: 'alt' },
        caption: 'cap',
        children: [text('')],
      },
      { type: 'code', language: 'js', children: [text('const a')] },
      { type: 'button', buttonType: 'link', label: 'go', link: { url: '/go' } },
      { type: 'chartkit-chart', spec: { title: 'sales' }, children: [text('')] },
      { type: 'details', summary: 'more', children: paragraph(text('inside')) },
    ]);
    expect(out[0]).toMatchObject({
      image: { url: '/a.png', alternativeText: 'ALT' },
      caption: 'CAP',
    });
    expect(out[1].children[0].text).toBe('const a');
    expect(out[2]).toMatchObject({ label: 'GO', link: { url: '/go' } });
    expect(out[3].spec.title).toBe('sales');
    expect(out[4]).toMatchObject({ summary: 'MORE', children: paragraph(text('INSIDE')) });
  });

  /**
   * The seeds hold every block the editor can make. Upper-casing them must
   * change letters and nothing else, so lower-casing both sides has to match.
   */
  it.each(['plugin', 'react', 'astro'])('changes only prose in the %s showcase', (name) => {
    const file = new URL(
      `../../../examples/strapi-app/src/seeds/${name}-showcase.json`,
      import.meta.url
    );
    const { content: source } = JSON.parse(readFileSync(file, 'utf8'));
    const { out, segments } = blocks(source);

    const flat = (value: unknown): unknown =>
      JSON.parse(JSON.stringify(value).toLowerCase(), (key, entry) =>
        key === 'children' && Array.isArray(entry)
          ? entry.filter((child) => Object.keys(child).length > 2 || child.text !== '')
          : entry
      );

    expect(segments.length).toBeGreaterThan(20);
    expect(out).not.toEqual(source);
    expect(flat(out)).toEqual(flat(source));
  });
});

describe('checking what came back', () => {
  const source = 'a <g id="1">b</g> <x id="2"/> <k>Strapi</k>';

  it('accepts a new order, and a group split in two', () => {
    expect(() =>
      assertSameMarkup(source, '<k>Strapi</k> <x id="2"></x><g id="1">b</g> c <g id="1">d</g>')
    ).not.toThrow();
  });

  it.each([
    ['a lost tag', 'a b <x id="2"/> <k>Strapi</k>'],
    ['a repeated placeholder', '<g id="1">b</g><x id="2"/><x id="2"/><k>Strapi</k>'],
    ['a moved tag', '<g id="1">b <x id="2"/></g> <k>Strapi</k>'],
    ['a translated term', 'a <g id="1">b</g> <x id="2"/> <k>Strapiego</k>'],
    ['an invented tag', `${source}<b>x</b>`],
    ['an unclosed tag', 'a <g id="1">b <x id="2"/> <k>Strapi</k>'],
    ['an empty answer', ''],
  ])('refuses %s', (_, translation) => {
    expect(() => assertSameMarkup(source, translation)).toThrow();
  });

  it('reads an unescaped ampersand as itself', () => {
    expect(parseMarkup('a & b') as MarkupNode[]).toEqual([{ type: 'text', value: 'a & b' }]);
  });
});
