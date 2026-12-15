import { TITLE_WIDTH } from './analysis/checks';

const TITLE_FONT = '20px Arial, sans-serif';

let context: CanvasRenderingContext2D | null = null;

/** How wide a title is in a search result. Letters differ too much to count them. */
export const measureTitle = (title: string): number => {
  context ??= document.createElement('canvas').getContext('2d');
  if (!context) return 0;
  context.font = TITLE_FONT;
  return context.measureText(title).width;
};

/** The title as a search result shows it: cut at a word, with dots after it. */
export const cutTitle = (title: string): string => {
  if (measureTitle(title) <= TITLE_WIDTH) return title;
  const words = title.split(' ');
  while (words.length > 1 && measureTitle(`${words.join(' ')} ...`) > TITLE_WIDTH) words.pop();
  return `${words.join(' ')} ...`;
};
