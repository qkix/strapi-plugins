import * as React from 'react';

import { useFetchClient } from '@strapi/admin/strapi-admin';
import { Button, Flex, Link, Typography } from '@strapi/design-system';
import { Cross, ExternalLink, Eye } from '@strapi/icons';

import { DOCS, routes } from '../api';
import type { Address, EntryQuery } from '../api';
import { useMarkedLayout } from '../layout';
import { useSetting } from '../settings';
import { openSeparateWindow, refresh, open as openIn, separateWindow, webAddress } from '../site';
import { NARROWEST_WINDOW } from '../size';
import { PreviewPane } from './PreviewPane';
import { useWindowWidth } from './useWindowWidth';

/** Where to look, and which save it was. */
export interface Shown {
  url: string;
  version: string;
}

/** The address of the entry, asked for again after every save: a new slug moves the page. */
const useAddress = (uid: string, entry: EntryQuery, version: string) => {
  const { get } = useFetchClient();
  const [answer, setAnswer] = React.useState<{ address: Address; version: string } | null>(null);
  const { documentId, locale, status } = entry;

  React.useEffect(() => {
    if (!documentId) return undefined;
    let current = true;
    get<{ data: Address }>(routes.address(uid), { params: { documentId, locale, status } })
      .then(({ data }) => data.data)
      // Not readable, or gone in the meantime. Either way there is nothing to show.
      .catch((): Address => ({ state: 'none' }))
      .then((address) => {
        if (current) setAnswer({ address, version });
      });
    return () => {
      current = false;
    };
  }, [get, uid, documentId, locale, status, version]);

  return answer;
};

const Note = ({ children }: { children: React.ReactNode }) => (
  <Typography variant="pi" textColor="neutral600">
    {children}
  </Typography>
);

const PanelContent = ({
  uid,
  entry,
  address,
  version,
}: {
  uid: string;
  entry: EntryQuery;
  address: Address;
  version: string;
}) => {
  const panel = React.useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useSetting<boolean>('open', false);
  const fits = useWindowWidth() >= NARROWEST_WINDOW;
  const url = address.state === 'ready' ? webAddress(address.url) : null;

  const isBeside = fits && isOpen && url !== null;
  useMarkedLayout(panel, isBeside);

  // The separate window follows the editor from entry to entry.
  const last = React.useRef<Shown | null>(null);
  React.useEffect(() => {
    if (!url) return;
    const site = separateWindow();
    if (site && last.current?.url !== url) openIn(site, url);
    else if (site && last.current?.version !== version) refresh(site, url);
    last.current = { url, version };
  }, [url, version]);

  if (address.state === 'setup') {
    return (
      <Note>
        Strapi does not know the address of your site yet.{' '}
        <Link href={DOCS} isExternal>
          How to set it up
        </Link>
      </Note>
    );
  }
  if (!url) {
    return (
      <Note>
        The address of the preview could not be worked out. A developer will find the reason in the
        Strapi log.
      </Note>
    );
  }

  return (
    <Flex ref={panel} direction="column" alignItems="stretch" gap={2} width="100%">
      {fits && (
        <Button
          variant="secondary"
          fullWidth
          startIcon={isOpen ? <Cross /> : <Eye />}
          onClick={() => setIsOpen(!isOpen)}
        >
          {isOpen ? 'Close' : 'Show here'}
        </Button>
      )}
      <Button
        variant="tertiary"
        fullWidth
        startIcon={<ExternalLink />}
        onClick={() => openSeparateWindow(url)}
      >
        New window
      </Button>
      {isBeside && (
        <PreviewPane
          uid={uid}
          entry={entry}
          shown={{ url, version }}
          onClose={() => setIsOpen(false)}
        />
      )}
    </Flex>
  );
};

/**
 * The panel in the edit view.
 *
 * Strapi calls this as a component, which is why it may use hooks and still
 * answer null: an entry without a page has no panel.
 */
export const SidecarPanel = ({ model, document, activeTab }: any) => {
  const entry: EntryQuery = {
    documentId: document?.documentId ?? '',
    ...(document?.locale ? { locale: document.locale } : {}),
    status: activeTab === 'published' ? 'published' : 'draft',
  };
  const answer = useAddress(model, entry, `${document?.updatedAt} ${document?.status}`);

  if (!entry.documentId || !answer || answer.address.state === 'none') return null;
  return {
    title: 'Side preview',
    content: <PanelContent uid={model} entry={entry} {...answer} />,
  };
};
