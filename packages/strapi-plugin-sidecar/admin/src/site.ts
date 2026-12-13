/**
 * Talking to the site, in the frame or in its own window.
 *
 * The messages are the ones Strapi's own preview uses, so a site that is set up
 * for that needs nothing new. A site that says `previewReady` fetches its data
 * again when it hears `strapiUpdate`. One that stays silent is loaded again.
 */

/** Windows that said they can refresh themselves, and the origin they said it from. */
const ready = new Map<MessageEventSource, string>();

export const listenForSites = (): void => {
  window.addEventListener('message', ({ data, source, origin }) => {
    if (source && data?.type === 'previewReady') ready.set(source, origin);
  });
};

/** Opens an address. Whatever was there before no longer speaks for the window. */
export const open = (site: Window, url: string): void => {
  ready.delete(site);
  site.location.replace(url);
};

export const refresh = (site: Window, url: string): void => {
  const origin = ready.get(site);
  if (origin) site.postMessage({ type: 'strapiUpdate' }, origin);
  else open(site, url);
};

/* A separate window outlives the entry it was opened from, so it is kept here. */

let separate: Window | null = null;

export const separateWindow = (): Window | null => (separate && !separate.closed ? separate : null);

export const openSeparateWindow = (url: string): void => {
  const current = separateWindow();
  if (current) {
    open(current, url);
    current.focus();
    return;
  }
  separate = window.open(url, 'sidecar-preview', 'popup,width=1280,height=900');
};

/** The address, if it is one a browser may be sent to. */
export const webAddress = (url: string): string | null => {
  try {
    const address = new URL(url, window.location.origin);
    return ['http:', 'https:'].includes(address.protocol) ? address.href : null;
  } catch {
    return null;
  }
};
