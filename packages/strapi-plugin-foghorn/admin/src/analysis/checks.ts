import type { Content } from './content';
import { textOf } from './paths';
import type { Seo, Slot } from './seo';

/**
 * Search engines do not publish limits. These are where results are cut off
 * today, so they give advice and never block anything.
 */
export const TITLE_WIDTH = 580;
export const TITLE_SHORT = 20;
export const DESCRIPTION_LONG = 160;
export const DESCRIPTION_SHORT = 50;
/** The narrowest image that Facebook and LinkedIn show as a large card. */
export const IMAGE_WIDTH = 600;

export interface Finding {
  id: string;
  level: 'problem' | 'advice';
  text: string;
  /** The things it is about, e.g. the images. */
  items?: string[];
  fix?: { label: string; slot: Slot; value: string };
}

/** The opening of the page, ended at a sentence if there is one, or else at a word. */
export const summarise = (paragraphs: string[]): string => {
  const text = paragraphs.find(({ length }) => length >= DESCRIPTION_SHORT) ?? '';
  if (text.length <= DESCRIPTION_LONG) return text;

  const start = text.slice(0, DESCRIPTION_LONG + 1);
  const sentence = start.slice(0, DESCRIPTION_LONG).match(/^[\s\S]*[.!?](?=\s)/)?.[0] ?? '';
  if (sentence.length >= DESCRIPTION_SHORT) return sentence;

  const word = start.slice(0, DESCRIPTION_LONG).replace(/\s+\S*$/, '');
  return `${word.replace(/[\s,;:.-]+$/, '')}…`;
};

const isWebAddress = (value: string): boolean => /^https?:\/\/[^\s/]+/i.test(value);

/** Robots rules are a list; `none` means noindex and nofollow. */
export const isHidden = (robots: string): boolean =>
  robots
    .toLowerCase()
    .split(/[\s,]+/)
    .some((rule) => rule === 'noindex' || rule === 'none');

const quote = (text: string): string => `"${text}"`;

export const check = ({
  seo,
  content,
  mainTitle,
  measure,
}: {
  seo: Seo;
  content: Content;
  /** What the entry is called in Strapi. */
  mainTitle: string;
  /** The width of a title in a search result, in pixels. */
  measure: (title: string) => number;
}): Finding[] => {
  const findings: Finding[] = [];
  const add = (finding: Finding) => findings.push(finding);
  const { title, description, social } = seo;

  if (isHidden(seo.robots)) {
    add({
      id: 'noindex',
      level: 'problem',
      text: 'Search engines are told not to show this page (noindex).',
    });
  }

  if (title) {
    const width = measure(title.value);
    if (!title.value) {
      add({
        id: 'title-missing',
        level: 'problem',
        text: 'There is no title for search engines.',
        ...(mainTitle
          ? { fix: { label: 'Use the name of the entry', slot: title, value: mainTitle } }
          : {}),
      });
    } else if (width > TITLE_WIDTH) {
      add({ id: 'title-long', level: 'advice', text: 'The title is long and may be cut off.' });
    } else if (title.value.length < TITLE_SHORT) {
      add({
        id: 'title-short',
        level: 'advice',
        text: 'The title is short. There is room to say more.',
      });
    }
  }

  if (description) {
    const { length } = description.value;
    const summary = summarise(content.paragraphs);
    if (!length) {
      add({
        id: 'description-missing',
        level: 'problem',
        text: 'There is no description. Search engines will pick a piece of the page.',
        ...(summary
          ? { fix: { label: 'Use the opening of the text', slot: description, value: summary } }
          : {}),
      });
    } else if (length > DESCRIPTION_LONG) {
      add({
        id: 'description-long',
        level: 'advice',
        text: `The description has ${length} characters and may be cut off after about ${DESCRIPTION_LONG}.`,
      });
    } else if (length < DESCRIPTION_SHORT) {
      add({
        id: 'description-short',
        level: 'advice',
        text: 'The description is short. There is room to say more.',
      });
    }
  }

  const shared = social.image ?? seo.image;
  if (!shared && seo.imagePath) {
    add({
      id: 'image-missing',
      level: 'advice',
      text: 'There is no image for when the page is shared.',
    });
  } else if (shared?.width && shared.width < IMAGE_WIDTH) {
    add({
      id: 'image-small',
      level: 'advice',
      text: `The image for sharing is ${shared.width} px wide. Social networks want at least ${IMAGE_WIDTH}.`,
    });
  }

  if (seo.canonical && !isWebAddress(seo.canonical)) {
    add({
      id: 'canonical',
      level: 'problem',
      text: 'The canonical address has to be a whole one, starting with https://.',
    });
  }

  const withoutAlt = content.images.filter(({ alt }) => !alt);
  if (withoutAlt.length) {
    add({
      id: 'alt',
      level: 'problem',
      text:
        withoutAlt.length === 1
          ? 'An image has no alternative text. That is fine only if it is decoration.'
          : `${withoutAlt.length} images have no alternative text. That is fine only for decoration.`,
      items: withoutAlt.map(({ name, field }) => `${name || 'Image'} in ${field}`),
    });
  }

  const { headings } = content;
  const main = headings.filter(({ level }) => level === 1);
  if (main.length > 1) {
    add({
      id: 'headings-main',
      level: 'advice',
      text: `The text has ${main.length} headings of level 1. A page usually has one, its title.`,
      items: main.map(({ text }) => quote(textOf(text))),
    });
  }
  const empty = headings.filter(({ text }) => !text).length;
  if (empty) {
    add({
      id: 'headings-empty',
      level: 'problem',
      text: empty === 1 ? 'A heading is empty.' : `${empty} headings are empty.`,
    });
  }
  const skipped = headings.filter(({ level, field }, index) => {
    const before = headings[index - 1];
    return before?.field === field && level > before.level + 1;
  });
  if (skipped.length) {
    add({
      id: 'headings-skipped',
      level: 'advice',
      text: 'Some headings skip a level.',
      items: skipped.map(({ text, level }) => `${quote(text)}, level ${level}`),
    });
  }

  return findings;
};
