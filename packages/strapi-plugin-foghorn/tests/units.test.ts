import { describe, expect, it } from 'vitest';

import { check, isHidden, summarise } from '../admin/src/analysis/checks';
import { readContent, readRichText } from '../admin/src/analysis/content';
import type { Content } from '../admin/src/analysis/content';
import { fillAddress } from '../admin/src/analysis/paths';
import { change, findSeo, onlyReadable } from '../admin/src/analysis/seo';
import type { Components, Data, Schema } from '../admin/src/analysis/types';
import config from '../server/src/config';

const components: Components = {
  'shared.seo': {
    attributes: {
      metaTitle: { type: 'string' },
      metaDescription: { type: 'text' },
      metaImage: { type: 'media' },
      openGraph: { type: 'component', component: 'shared.open-graph' },
      metaRobots: { type: 'string', default: 'index' },
      canonicalURL: { type: 'string' },
    },
  },
  'shared.open-graph': {
    attributes: {
      ogTitle: { type: 'string' },
      ogDescription: { type: 'string' },
      ogImage: { type: 'media' },
    },
  },
  'old.seo': {
    attributes: {
      metaTitle: { type: 'string' },
      metaDescription: { type: 'text' },
      metaSocial: { type: 'component', component: 'old.meta-social', repeatable: true },
    },
  },
  'old.meta-social': {
    attributes: {
      socialNetwork: { type: 'enumeration' },
      title: { type: 'string' },
      description: { type: 'string' },
      image: { type: 'media' },
    },
  },
  'shared.section': {
    attributes: {
      body: { type: 'richtext' },
      photo: { type: 'media' },
      inner: { type: 'component', component: 'shared.section', repeatable: true },
    },
  },
};

const schema: Schema = {
  attributes: {
    title: { type: 'string' },
    body: { type: 'json' },
    blocks: { type: 'dynamiczone', components: ['shared.section', 'shared.seo'] },
    meta: { type: 'component', component: 'shared.seo' },
  },
};

const withoutSeo: Schema = {
  attributes: { title: { type: 'string' }, blocks: schema.attributes.blocks },
};

const photo = (alternativeText: string | null = null, more = {}) => ({
  url: '/uploads/a.jpg',
  name: 'a.jpg',
  mime: 'image/jpeg',
  alternativeText,
  ...more,
});

const text = (value: string) => [{ type: 'text', text: value }];
const heading = (level: number, value: string) => ({
  type: 'heading',
  level,
  children: text(value),
});

const read = (source: string): Content => {
  const content: Content = { headings: [], images: [], paragraphs: [] };
  readRichText(source, 'body', content);
  return content;
};

describe('where the SEO fields are', () => {
  it('finds the component under any name', () => {
    const seo = findSeo({ meta: { metaTitle: ' Hello ' } }, schema, components);
    expect(seo?.title).toEqual({ path: 'meta.metaTitle', value: 'Hello' });
    expect(seo?.imagePath).toBe('meta.metaImage');
  });

  it('finds it before it is added to the entry', () => {
    const seo = findSeo({ meta: null }, schema, components)!;
    expect(change(seo, seo.title!, 'Hello')).toEqual([
      'meta',
      { metaRobots: 'index', metaTitle: 'Hello' },
    ]);
  });

  it('changes only one field once it is there', () => {
    const seo = findSeo({ meta: { metaTitle: 'Old' } }, schema, components)!;
    expect(change(seo, seo.title!, 'New')).toEqual(['meta.metaTitle', 'New']);
  });

  it('finds it inside a dynamic zone', () => {
    const values = {
      blocks: [
        { __component: 'shared.section' },
        { __component: 'shared.seo', metaDescription: 'D' },
      ],
    };
    const seo = findSeo(values, withoutSeo, components);
    expect(seo?.description).toEqual({ path: 'blocks.1.metaDescription', value: 'D' });
  });

  it('has nothing to say about a type without any', () => {
    expect(findSeo({ blocks: [] }, withoutSeo, components)).toBeNull();
  });

  it('uses the fields from the configuration', () => {
    const fields = { title: 'title', image: 'cover' };
    const seo = findSeo({ title: 'T', cover: photo() }, withoutSeo, components, fields);
    expect(seo?.title).toEqual({ path: 'title', value: 'T' });
    expect(seo?.description).toBeNull();
    expect(seo?.image?.url).toBe('/uploads/a.jpg');
  });

  it('reads what social networks get, in the new shape and the old one', () => {
    const values = { meta: { openGraph: { ogTitle: 'OG', ogImage: photo() } } };
    expect(findSeo(values, schema, components)?.social).toMatchObject({
      title: 'OG',
      image: { url: '/uploads/a.jpg' },
    });

    const old: Schema = { attributes: { seo: { type: 'component', component: 'old.seo' } } };
    const metaSocial = [
      { socialNetwork: 'Twitter', title: 'T' },
      { socialNetwork: 'Facebook', title: 'F' },
    ];
    expect(findSeo({ seo: { metaSocial } }, old, components)?.social.title).toBe('F');
  });

  it('leaves out fields that the role may not see', () => {
    const seo = onlyReadable(
      findSeo({ meta: {} }, schema, components)!,
      (path) => path === 'meta.metaTitle'
    );
    expect(seo.title).not.toBeNull();
    expect(seo.description).toBeNull();
    expect(seo.imagePath).toBeNull();
  });
});

describe('what the page is made of', () => {
  it('reads blocks, also the ones inside a callout', () => {
    const body = [
      heading(2, 'One'),
      { type: 'paragraph', children: [...text('Some '), { type: 'link', children: text('link') }] },
      {
        type: 'callout',
        children: [
          heading(3, 'Two'),
          {
            type: 'image',
            image: { url: 'https://x.test/b%20c.png?w=1' },
            children: text(''),
          },
        ],
      },
      { type: 'code', children: text('# no') },
    ];
    expect(readContent({ body }, schema, components)).toEqual({
      headings: [
        { level: 2, text: 'One', field: 'body' },
        { level: 3, text: 'Two', field: 'body' },
      ],
      images: [{ alt: '', name: 'b c.png', field: 'body' }],
      paragraphs: ['Some link'],
    });
  });

  it('reads dynamic zones and the components nested in them', () => {
    const blocks = [
      {
        __component: 'shared.section',
        photo: photo('A dog'),
        inner: [{ body: '## Deep', photo: [photo(null, { name: 'b.jpg' })] }],
      },
    ];
    expect(readContent({ blocks }, schema, components)).toMatchObject({
      headings: [{ level: 2, text: 'Deep', field: 'blocks' }],
      images: [
        { alt: 'A dog', field: 'blocks' },
        { alt: '', name: 'b.jpg', field: 'blocks' },
      ],
    });
  });

  it('keeps the SEO component and files that are not images out of it', () => {
    const values = {
      meta: { metaImage: photo(), metaDescription: 'Not the text' },
      blocks: [
        { __component: 'shared.seo', metaImage: photo() },
        { __component: 'shared.section', photo: photo(null, { mime: 'video/mp4' }) },
      ],
    };
    expect(readContent(values, schema, components)).toEqual({
      headings: [],
      images: [],
      paragraphs: [],
    });
  });

  it('survives unexpected values', () => {
    for (const body of [null, {}, 'text', [null], [{ type: 'bar', data: [1] }], 5]) {
      const content = readContent({ body, blocks: 'x', meta: 1 }, schema, components);
      expect(content.headings).toEqual([]);
    }
  });

  it('reads markdown', () => {
    const { headings, images, paragraphs } = read(
      '# One #\n\nSome **bold** and [a link](/x), snake_case_name.\n\n![](/u/a.png)\n\n![Cat](b.png "t")\n\n- item\n\n###### Six\n\n#hashtag'
    );
    expect(headings.map(({ level, text: words }) => [level, words])).toEqual([
      [1, 'One'],
      [6, 'Six'],
    ]);
    expect(images.map(({ alt, name }) => [alt, name])).toEqual([
      ['', 'a.png'],
      ['Cat', 'b.png'],
    ]);
    expect(paragraphs[0]).toBe('Some bold and a link, snake_case_name.');
  });

  it('reads HTML', () => {
    const { headings, images, paragraphs } = read(
      `<h2 class="a">A &amp; <em>b</em></h2><p>First <strong>one</strong>.</p><img alt='' src="/a.png"><img data-alt="no" src=/b.png alt="B > C">`
    );
    expect(headings).toEqual([{ level: 2, text: 'A & b', field: 'body' }]);
    expect(images.map(({ alt, name }) => [alt, name])).toEqual([
      ['', 'a.png'],
      ['B > C', 'b.png'],
    ]);
    expect(paragraphs).toEqual(['First one.']);
  });

  it('does not read code as content', () => {
    const source =
      'Before\n\n```md\n# no\n![](x.png)\n```\n\nUse `<img src="y.png">` here.\n\n<pre><h1>no</h1></pre>\n\n~~~\n# open to the end';
    const { headings, images } = read(source);
    expect(headings).toEqual([]);
    expect(images).toEqual([]);
  });
});

describe('the description taken from the text', () => {
  it('skips a paragraph that is too short to say anything', () => {
    const long = 'This paragraph is long enough to tell somebody what the page is about.';
    expect(summarise(['Short.', long])).toBe(long);
    expect(summarise(['Short.'])).toBe('');
  });

  it('ends at a sentence, or at a word', () => {
    const sentence = 'A first sentence that is long enough to stand here on its own.';
    expect(summarise([`${sentence} ${'word '.repeat(40)}`])).toBe(sentence);

    const cut = summarise(['word '.repeat(60).trim()]);
    expect(cut).toMatch(/word…$/);
    expect(cut.length).toBeLessThanOrEqual(160);
  });
});

describe('the checks', () => {
  const ids = (meta: Data | null, values: Data = {}, mainTitle = 'The name of the entry') => {
    const all = { meta, ...values };
    return check({
      seo: findSeo(all, schema, components)!,
      content: readContent(all, schema, components),
      mainTitle,
      measure: (title) => title.length * 10,
    });
  };
  const good = {
    metaTitle: 'A title of the right length',
    metaDescription: 'A description that says enough about the page to be useful to people.',
    metaImage: photo(null, { width: 1200 }),
  };
  const idsOf = (meta: Data | null, values?: Data) => ids(meta, values).map(({ id }) => id);

  it('has nothing to say about a good page', () => {
    expect(idsOf(good)).toEqual([]);
  });

  it('offers texts for what is missing', () => {
    const opening = 'This is how the page starts, and it is long enough to be a description.';
    const findings = ids(null, { body: [{ type: 'paragraph', children: text(opening) }] });
    expect(findings.map(({ id, fix }) => [id, fix?.value])).toEqual([
      ['title-missing', 'The name of the entry'],
      ['description-missing', opening],
      ['image-missing', undefined],
    ]);
  });

  it('offers nothing when there is nothing to offer', () => {
    expect(ids(null, {}, '').some(({ fix }) => fix)).toBe(false);
  });

  it.each([
    ['title-long', { metaTitle: 'x'.repeat(59) }],
    ['title-short', { metaTitle: 'Home' }],
    ['description-long', { metaDescription: 'x'.repeat(161) }],
    ['description-short', { metaDescription: 'Short' }],
    ['image-small', { metaImage: photo(null, { width: 300 }) }],
    ['canonical', { canonicalURL: '/about' }],
    ['noindex', { metaRobots: 'NOINDEX, follow' }],
  ])('reports %s', (id, meta) => {
    expect(idsOf({ ...good, ...meta })).toEqual([id]);
  });

  it('prefers the image meant for social networks', () => {
    const openGraph = { ogImage: photo(null, { width: 1200 }) };
    expect(idsOf({ ...good, metaImage: null, openGraph })).toEqual([]);
  });

  it('reports images and headings', () => {
    const body = [
      heading(1, 'A'),
      heading(1, 'B'),
      heading(3, 'C'),
      heading(4, ' '),
      { type: 'image', image: { url: '/a.png' }, children: text('') },
    ];
    const findings = ids(good, { body });
    expect(findings.map(({ id, items }) => [id, items])).toEqual([
      ['alt', ['a.png in body']],
      ['headings-main', ['"A"', '"B"']],
      ['headings-empty', undefined],
      ['headings-skipped', ['"C", level 3']],
    ]);
  });

  it('does not compare headings of different fields', () => {
    const blocks = [{ __component: 'shared.section', body: '#### Four' }];
    expect(idsOf(good, { body: [heading(2, 'Two')], blocks })).toEqual([]);
  });

  it('knows the rules that hide a page', () => {
    expect(['noindex', 'none', 'index,noindex'].every(isHidden)).toBe(true);
    expect(['', 'index, follow', 'max-snippet:-1', 'noimageindex'].some(isHidden)).toBe(false);
  });
});

describe('the address', () => {
  it('is filled in from the form', () => {
    expect(fillAddress('/{locale}/{slug}', { slug: 'łódź' }, 'pl')).toBe('/pl/%C5%82%C3%B3d%C5%BA');
    expect(fillAddress('/{id}/{parent.slug}', { id: 5, parent: { slug: 'a/b' } })).toBe('/5/a/b');
  });

  it('is unknown while a part of it is empty', () => {
    expect(fillAddress('/{slug}', { slug: '' })).toBeNull();
    expect(fillAddress('/{locale}/a', {})).toBeNull();
  });
});

describe('the configuration', () => {
  it('may be left out', () => {
    expect(() => config.validator(config.default as never)).not.toThrow();
    expect(() => config.validator()).not.toThrow();
  });

  it.each([
    [{ site: 'example.com' }, 'config.site'],
    [{ site: 'javascript:alert(1)' }, 'config.site'],
    [{ siteName: 5 }, 'config.siteName'],
    [{ addresses: [] }, 'config.addresses'],
    [{ addresses: { a: 'x' } }, 'config.addresses["a"]'],
    [{ addresses: { a: () => '/x' } }, 'config.addresses["a"]'],
    [{ fields: { a: 'title' } }, 'config.fields["a"]'],
    [{ fields: { a: { name: 'title' } } }, 'config.fields["a"]'],
  ])('says what is wrong with %j', (options, message) => {
    expect(() => config.validator(options)).toThrow(message);
  });
});
