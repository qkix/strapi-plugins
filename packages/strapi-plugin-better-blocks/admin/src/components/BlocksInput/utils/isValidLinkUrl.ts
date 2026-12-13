/**
 * Whether a value typed into the link popover can be saved as a link url.
 *
 * Accepts absolute urls (`https://...`, `mailto:...`), root-relative paths
 * (`/page`) and same-page anchors (`#form`, or `#` alone for the top of the
 * page). The last two have no scheme, so they are parsed against a base.
 */
export const isValidLinkUrl = (url: string): boolean => {
  const isRelative = url.startsWith('/') || url.startsWith('#');

  try {
    // eslint-disable-next-line no-new
    new URL(url, isRelative ? 'https://strapi.io' : undefined);
    return true;
  } catch {
    return false;
  }
};
