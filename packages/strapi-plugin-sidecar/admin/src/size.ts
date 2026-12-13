/** Below this Strapi moves the side panels into a drawer, and two columns do not fit. */
export const NARROWEST_WINDOW = 1080;

export const NARROWEST_PREVIEW = 360;
const NARROWEST_EDITOR = 660;

export const widestPreview = (windowWidth: number): number => windowWidth - NARROWEST_EDITOR;

export const fitPreview = (width: number, windowWidth: number): number =>
  Math.round(Math.max(NARROWEST_PREVIEW, Math.min(width, widestPreview(windowWidth))));

/** Enough room to read the page, without squeezing the form on a laptop. */
export const usualPreview = (windowWidth: number): number =>
  fitPreview(windowWidth * 0.42, windowWidth);

export const SCREENS = {
  panel: { label: 'Panel width', width: null },
  phone: { label: 'Phone', width: 390 },
  tablet: { label: 'Tablet', width: 820 },
  computer: { label: 'Computer', width: 1280 },
} as const;

export type Screen = keyof typeof SCREENS;

/**
 * How to show a screen of one width in a panel of another.
 *
 * The page is given the width it would really have, so that it picks the right
 * layout, and is then made smaller to fit. It is never made larger.
 */
export const frameFor = (
  screen: Screen,
  panel: { width: number; height: number }
): { width: number; height: number; scale: number } => {
  // Not measured yet.
  if (!panel.width) return { ...panel, scale: 1 };
  const wanted = SCREENS[screen].width;
  // A computer is at least this wide. With more room there is no reason to stop.
  const width =
    wanted === null ? panel.width : screen === 'computer' ? Math.max(wanted, panel.width) : wanted;
  const scale = Math.min(1, panel.width / width);
  return { width, height: panel.height / scale, scale };
};
