import * as React from 'react';

import { createGlobalStyle } from 'styled-components';

/**
 * Makes room for the preview.
 *
 * Strapi has no place for a second column, so the admin gets narrower and the
 * edit view is told to use what is left better. Its own breakpoints cannot help:
 * they look at the window, which has not changed.
 *
 * The parts of the edit view are found by starting from our own panel and walking
 * up, because the class names are generated. Anything that is not found stays as
 * Strapi drew it.
 */

const GRID = 'data-sidecar-grid';
const PADDED = 'data-sidecar-padded';
const MAIN = '[data-strapi-main-content]';

export const LayoutStyles = createGlobalStyle<{ $width: number }>`
  #strapi {
    width: calc(100% - ${({ $width }) => $width}px);
  }

  /* The list of content types. Closing the preview brings it back. */
  *:has(> ${MAIN}) {
    grid-template-columns: 1fr !important;
  }
  *:has(+ ${MAIN}) {
    display: none !important;
  }

  [${GRID}] {
    grid-template-columns: minmax(0, 1fr) 208px !important;
  }
  [${GRID}] > * {
    grid-column: auto !important;
  }
  [${PADDED}] {
    padding-left: 24px !important;
    padding-right: 24px !important;
  }
`;

const findGrid = (from: HTMLElement): HTMLElement | null => {
  const main = from.closest(MAIN);
  for (let at = from.parentElement; at && at !== main; at = at.parentElement) {
    // The form and the side panels, and nothing else.
    if (at.children.length === 2 && getComputedStyle(at).display === 'grid') return at;
  }
  return null;
};

/** Strapi's margin for a wide window. A half of one has no room for it. */
const WIDE = 40;
const isPadded = (element: Element) => parseFloat(getComputedStyle(element).paddingLeft) >= WIDE;

/** What holds the form and the panels, and the header above it. */
const findPadded = (grid: HTMLElement): Element[] => {
  const main = grid.closest(MAIN);
  for (let at = grid.parentElement; at && at !== main; at = at.parentElement) {
    if (isPadded(at)) {
      return [...(at.parentElement?.children ?? [])]
        .flatMap((sibling) => [sibling, ...sibling.children])
        .filter(isPadded);
    }
  }
  return [];
};

/** Marks the parts of the edit view the styles above are about. */
export const useMarkedLayout = (
  panel: React.RefObject<HTMLElement | null>,
  isOn: boolean
): void => {
  React.useLayoutEffect(() => {
    if (!isOn) return undefined;
    const grid = panel.current && findGrid(panel.current);
    if (!grid) return undefined;

    const padded = findPadded(grid);
    grid.setAttribute(GRID, '');
    padded.forEach((element) => element.setAttribute(PADDED, ''));
    return () => {
      grid.removeAttribute(GRID);
      padded.forEach((element) => element.removeAttribute(PADDED));
    };
  }, [panel, isOn]);
};
