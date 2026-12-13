import * as React from 'react';

import { useFetchClient } from '@strapi/admin/strapi-admin';
import {
  Box,
  Button,
  Flex,
  IconButton,
  SingleSelect,
  SingleSelectOption,
  Typography,
} from '@strapi/design-system';
import { ArrowClockwise, Cross, ExternalLink } from '@strapi/icons';
import { createPortal } from 'react-dom';
import { styled } from 'styled-components';

import { routes } from '../api';
import type { EntryQuery, FrameCheck } from '../api';
import { LayoutStyles } from '../layout';
import { useSetting } from '../settings';
import { open, openSeparateWindow, refresh } from '../site';
import {
  fitPreview,
  frameFor,
  NARROWEST_PREVIEW,
  SCREENS,
  usualPreview,
  widestPreview,
} from '../size';
import type { Screen } from '../size';
import type { Shown } from './SidecarPanel';
import { useWindowWidth } from './useWindowWidth';

/**
 * Everything a site needs, except taking over the window around it: a site that
 * breaks out of frames would otherwise throw away what is being written.
 */
const SANDBOX = [
  'allow-scripts',
  'allow-same-origin',
  'allow-forms',
  'allow-modals',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
  'allow-downloads',
  'allow-presentation',
  'allow-storage-access-by-user-activation',
].join(' ');

const STEP = 24;

const Pane = styled.aside<{ $width: number }>`
  position: fixed;
  inset: 0 0 0 auto;
  width: ${({ $width }) => $width}px;
  /* Over the admin, under its dialogs and menus. */
  z-index: 2;
  display: flex;
  flex-direction: column;
  background: ${({ theme }) => theme.colors.neutral100};
  border-left: 1px solid ${({ theme }) => theme.colors.neutral200};
`;

const Handle = styled.div`
  position: absolute;
  inset: 0 auto 0 -4px;
  width: 8px;
  cursor: col-resize;
  touch-action: none;
  z-index: 1;

  &:hover,
  &:focus-visible {
    outline: none;
    background: ${({ theme }) => theme.colors.primary600};
    opacity: 0.6;
  }
`;

const useSize = (element: React.RefObject<HTMLElement | null>) => {
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  React.useLayoutEffect(() => {
    const target = element.current;
    if (!target) return undefined;
    const measure = () => setSize({ width: target.clientWidth, height: target.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);
  return size;
};

/** The browser's own word that Strapi's security settings stopped the frame. */
const useRefusedByStrapi = (url: string): boolean => {
  const [refused, setRefused] = React.useState<string | null>(null);
  const { origin } = new URL(url);
  React.useEffect(() => {
    const listen = (event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective !== 'frame-src') return;
      if (event.blockedURI.startsWith(origin)) setRefused(origin);
    };
    document.addEventListener('securitypolicyviolation', listen);
    return () => document.removeEventListener('securitypolicyviolation', listen);
  }, [origin]);
  return refused === origin;
};

const explain = (check: FrameCheck): string => {
  switch (check.result) {
    case 'blocked':
      return `The site does not allow the admin panel to show it. It answers with "${check.header}: ${check.value}". A developer can allow ${window.location.origin} with a frame-ancestors rule. Until then, use a new window.`;
    case 'status':
      return `The site answers with an error (${check.status}) for this entry.`;
    case 'unreachable':
      return 'Strapi could not reach the site. It may be switched off, or only reachable from your computer.';
    default:
      return 'The site answers, and it may be shown here.';
  }
};

export const PreviewPane = ({
  uid,
  entry,
  shown,
  onClose,
}: {
  uid: string;
  entry: EntryQuery;
  shown: Shown;
  onClose: () => void;
}) => {
  const { url, version } = shown;
  const { get } = useFetchClient();
  const windowWidth = useWindowWidth();

  // 0 until somebody drags the edge: the usual width depends on the window.
  const [chosenWidth, setChosenWidth] = useSetting<number>('width', 0);
  const [isDragging, setIsDragging] = React.useState(false);
  const width = chosenWidth ? fitPreview(chosenWidth, windowWidth) : usualPreview(windowWidth);

  const [storedScreen, setScreen] = useSetting<string>('screen', 'panel');
  const screen = (storedScreen in SCREENS ? storedScreen : 'panel') as Screen;

  const stage = React.useRef<HTMLDivElement>(null);
  const size = frameFor(screen, useSize(stage));

  const frame = React.useRef<HTMLIFrameElement>(null);
  const last = React.useRef<Shown | null>(null);
  React.useEffect(() => {
    const site = frame.current?.contentWindow;
    if (!site) return;
    if (last.current?.url !== url) open(site, url);
    else if (last.current.version !== version) refresh(site, url);
    last.current = { url, version };
  }, [url, version]);

  const reload = () => {
    const site = frame.current?.contentWindow;
    if (site) open(site, url);
  };

  const refusedByStrapi = useRefusedByStrapi(url);
  const [check, setCheck] = React.useState<FrameCheck | null>(null);
  const { documentId, locale, status } = entry;
  const ask = React.useCallback(
    () =>
      get<{ data: FrameCheck }>(routes.check(uid), {
        params: { documentId, locale, status, origin: window.location.origin },
      })
        .then(({ data }) => data.data)
        .catch((): FrameCheck => ({ result: 'unreachable' })),
    [get, uid, documentId, locale, status]
  );
  // A refused frame is an empty box, so that is looked for without being asked.
  React.useEffect(() => {
    let current = true;
    setCheck(null);
    ask().then((answer) => {
      if (current && answer.result === 'blocked') setCheck(answer);
    });
    return () => {
      current = false;
    };
  }, [ask, url]);

  const resizeWith = (event: React.KeyboardEvent) => {
    const next: Record<string, number> = {
      ArrowLeft: width + STEP,
      ArrowRight: width - STEP,
      Home: widestPreview(windowWidth),
      End: NARROWEST_PREVIEW,
    };
    if (!(event.key in next)) return;
    event.preventDefault();
    setChosenWidth(fitPreview(next[event.key], windowWidth));
  };

  const message = refusedByStrapi
    ? `Strapi's security settings do not allow ${new URL(url).origin} in a frame. A developer can add it to preview.config.allowedOrigins in config/admin.ts.`
    : check && explain(check);

  return createPortal(
    <Pane $width={width} aria-label="Side preview">
      <LayoutStyles $width={width} />
      <Handle
        role="separator"
        aria-orientation="vertical"
        aria-label="Width of the preview"
        aria-valuemin={NARROWEST_PREVIEW}
        aria-valuemax={widestPreview(windowWidth)}
        aria-valuenow={width}
        tabIndex={0}
        onKeyDown={resizeWith}
        onDoubleClick={() => setChosenWidth(0)}
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          setIsDragging(true);
        }}
        onPointerMove={(event) => {
          if (isDragging) setChosenWidth(fitPreview(windowWidth - event.clientX, windowWidth));
        }}
        onLostPointerCapture={() => setIsDragging(false)}
      />
      <Flex
        justifyContent="space-between"
        gap={2}
        paddingTop={2}
        paddingBottom={2}
        paddingLeft={3}
        paddingRight={3}
        background="neutral0"
        borderColor="neutral150"
        borderWidth="0 0 1px 0"
      >
        <Box width="150px">
          <SingleSelect
            size="S"
            aria-label="Screen"
            value={screen}
            onChange={(value: string | number) => setScreen(String(value))}
          >
            {Object.entries(SCREENS).map(([name, { label }]) => (
              <SingleSelectOption key={name} value={name}>
                {label}
              </SingleSelectOption>
            ))}
          </SingleSelect>
        </Box>
        <Flex gap={1}>
          <Button variant="ghost" size="S" onClick={() => ask().then(setCheck)}>
            Check
          </Button>
          <IconButton variant="ghost" label="Reload" onClick={reload}>
            <ArrowClockwise />
          </IconButton>
          <IconButton variant="ghost" label="New window" onClick={() => openSeparateWindow(url)}>
            <ExternalLink />
          </IconButton>
          <IconButton variant="ghost" label="Close the preview" onClick={onClose}>
            <Cross />
          </IconButton>
        </Flex>
      </Flex>
      {message && (
        <Flex
          role="status"
          justifyContent="space-between"
          alignItems="flex-start"
          gap={2}
          padding={3}
          background={check?.result === 'ok' && !refusedByStrapi ? 'success100' : 'warning100'}
        >
          <Typography variant="pi" textColor="neutral800" style={{ overflowWrap: 'anywhere' }}>
            {message}
          </Typography>
          {!refusedByStrapi && (
            <IconButton
              variant="ghost"
              size="XS"
              label="Hide this message"
              onClick={() => setCheck(null)}
            >
              <Cross />
            </IconButton>
          )}
        </Flex>
      )}
      <Flex
        ref={stage}
        flex={1}
        minHeight={0}
        overflow="hidden"
        justifyContent="center"
        alignItems="flex-start"
      >
        <Box width={`${size.width * size.scale}px`} height="100%" shrink={0}>
          <iframe
            ref={frame}
            title="Side preview"
            sandbox={SANDBOX}
            style={{
              width: size.width,
              height: size.height,
              border: 0,
              background: '#fff',
              transform: size.scale < 1 ? `scale(${size.scale})` : undefined,
              transformOrigin: '0 0',
              // Otherwise the frame takes the pointer and the edge is let go.
              pointerEvents: isDragging ? 'none' : undefined,
            }}
          />
        </Box>
      </Flex>
    </Pane>,
    document.body
  );
};
