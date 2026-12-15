import * as React from 'react';

import { Flex, Modal, Typography } from '@strapi/design-system';
import { styled } from 'styled-components';

import { DESCRIPTION_LONG, isHidden, summarise } from '../analysis/checks';
import { fillAddress } from '../analysis/paths';
import type { Seo } from '../analysis/seo';
import type { Data, Settings } from '../analysis/types';
import { cutTitle } from '../measure';

/*
 * Both cards keep their own colours in the dark theme. They are pictures of
 * somewhere else, not a part of the admin panel.
 */
const Card = styled.div`
  background: #ffffff;
  border: 1px solid #dadce0;
  border-radius: 8px;
  font-family: Arial, sans-serif;
  overflow: hidden;
  width: 100%;
`;

const Result = styled(Card)`
  padding: 16px;
  color: #4d5156;
  font-size: 14px;
  line-height: 22px;
  overflow-wrap: anywhere;
`;

const ResultTitle = styled.div`
  color: #1a0dab;
  font-size: 20px;
  line-height: 26px;
  margin: 4px 0;
`;

const Shared = styled(Card)`
  max-width: 524px;
`;

const SharedImage = styled.img`
  display: block;
  width: 100%;
  aspect-ratio: 1.91;
  object-fit: cover;
`;

const NoImage = styled.div`
  display: grid;
  place-items: center;
  aspect-ratio: 1.91;
  background: #f0f2f5;
  color: #65676b;
  font-size: 14px;
`;

const SharedText = styled.div`
  padding: 12px 16px;
  background: #f0f2f5;
  color: #65676b;
  font-size: 14px;
  line-height: 20px;
`;

const Lines = styled.div<{ $lines: number }>`
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: ${({ $lines }) => $lines};
  overflow: hidden;
  overflow-wrap: anywhere;
`;

/** Uploads are stored without a domain when Strapi keeps the files itself. */
const fileAddress = (url: string): string =>
  url.startsWith('/') && !url.startsWith('//') ? `${(window as any).strapi.backendURL}${url}` : url;

const cutDescription = (text: string): string =>
  text.length <= DESCRIPTION_LONG
    ? text
    : `${text.slice(0, DESCRIPTION_LONG).replace(/\s+\S*$/, '')} ...`;

const parse = (address: string): URL | null => {
  try {
    return new URL(address);
  } catch {
    return null;
  }
};

export const PreviewModal = ({
  seo,
  values,
  mainTitle,
  opening,
  settings,
  pattern,
  locale,
  onClose,
}: {
  seo: Seo;
  values: Data;
  mainTitle: string;
  opening: string[];
  settings: Settings;
  pattern?: string;
  locale?: string;
  onClose: () => void;
}) => {
  const site = parse(settings.site);
  const path = pattern ? fillAddress(pattern, values, locale) : null;
  const page =
    parse(seo.canonical) ??
    (site && path ? parse(`${settings.site.replace(/\/+$/, '')}${path}`) : site);

  const host = page?.host ?? 'www.example.com';
  const steps = (page?.pathname ?? '/').split('/').filter(Boolean).map(decodeStep);
  const title = seo.title?.value || mainTitle || 'Untitled';
  const description = seo.description?.value || summarise(opening);
  const image = seo.social.image ?? seo.image;

  return (
    <Modal.Root open onOpenChange={(open: boolean) => !open && onClose()}>
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>Search and social</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Flex direction="column" alignItems="stretch" gap={6}>
            <Flex direction="column" alignItems="stretch" gap={2}>
              <Typography variant="delta" tag="h3">
                In search results
              </Typography>
              {isHidden(seo.robots) ? (
                <Typography textColor="danger600">
                  Nowhere. The page asks search engines not to show it (noindex).
                </Typography>
              ) : (
                <Result data-testid="foghorn-search">
                  <div style={{ color: '#202124' }}>{settings.siteName || host}</div>
                  <div style={{ fontSize: 12, lineHeight: '18px' }}>
                    {[`${page?.protocol ?? 'https:'}//${host}`, ...steps].join(' › ')}
                  </div>
                  <ResultTitle>{cutTitle(title)}</ResultTitle>
                  <div>{cutDescription(description)}</div>
                </Result>
              )}
              <Typography variant="pi" textColor="neutral600">
                An approximation. Search engines often choose another title or description.
              </Typography>
            </Flex>
            <Flex direction="column" alignItems="stretch" gap={2}>
              <Typography variant="delta" tag="h3">
                When shared
              </Typography>
              <Shared data-testid="foghorn-shared">
                {image ? (
                  <SharedImage src={fileAddress(image.url)} alt="" />
                ) : (
                  <NoImage>No image</NoImage>
                )}
                <SharedText>
                  <div style={{ fontSize: 12, textTransform: 'uppercase' }}>{host}</div>
                  <Lines $lines={2} style={{ color: '#050505', fontSize: 16, fontWeight: 600 }}>
                    {seo.social.title || title}
                  </Lines>
                  <Lines $lines={2}>{seo.social.description || description}</Lines>
                </SharedText>
              </Shared>
              <Typography variant="pi" textColor="neutral600">
                Facebook, LinkedIn and others differ in details.
              </Typography>
            </Flex>
          </Flex>
        </Modal.Body>
      </Modal.Content>
    </Modal.Root>
  );
};

/** Browsers and search results show readable words, not `%C5%82`. */
function decodeStep(step: string): string {
  try {
    return decodeURIComponent(step);
  } catch {
    return step;
  }
}
