import * as React from 'react';

import { Layouts, Page, useFetchClient } from '@strapi/admin/strapi-admin';
import { Box, Flex, Loader, Typography } from '@strapi/design-system';

import { ExportPanel } from '../components/ExportPanel';
import { ImportPanel } from '../components/ImportPanel';
import { routes } from '../api';
import type { CatalogueEntry } from '../api';
import { useT } from '../utils/translations';

const Panel = ({ children }: { children: React.ReactNode }) => (
  <Box
    padding={6}
    hasRadius
    background="neutral0"
    borderColor="neutral200"
    borderWidth="1px"
    borderStyle="solid"
    flex="1"
    minWidth="380px"
  >
    {children}
  </Box>
);

/**
 * Both directions on one page.
 *
 * Not tabs: taking a copy out of one environment and putting it into another is
 * one job done twice, and hiding half of it behind a tab makes the second half
 * feel like a different tool.
 */
export const TransferPage = () => {
  const { get } = useFetchClient();
  const t = useT();

  const [contentTypes, setContentTypes] = React.useState<CatalogueEntry[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let alive = true;

    get<{ contentTypes: CatalogueEntry[] }>(routes.contentTypes)
      .then(({ data }) => alive && setContentTypes(data.contentTypes))
      .catch(() => alive && setFailed(true))
      .finally(() => alive && setLoading(false));

    return () => {
      alive = false;
    };
  }, [get]);

  const exportable = contentTypes.filter((type) => type.canExport);
  const importable = contentTypes.filter((type) => type.canImport);

  return (
    <Page.Main>
      <Layouts.Header
        title={t('page.title', 'Ferry')}
        subtitle={t(
          'page.subtitle',
          'Move content in and out as JSON or CSV, with relations and components intact'
        )}
      />

      <Layouts.Content>
        {loading ? (
          <Flex justifyContent="center" padding={10}>
            <Loader small>{t('page.loading', 'Reading the schema')}</Loader>
          </Flex>
        ) : failed ? (
          <Typography textColor="danger600">
            {t('page.error', 'Could not read the list of content types.')}
          </Typography>
        ) : contentTypes.length === 0 ? (
          <Flex direction="column" gap={2} padding={10} alignItems="center">
            <Typography variant="delta">{t('page.empty.title', 'Nothing to carry yet')}</Typography>
            <Typography textColor="neutral600">
              {t(
                'page.empty.description',
                'A content type shows up here once there is one your role may read or edit.'
              )}
            </Typography>
          </Flex>
        ) : (
          <Flex gap={6} alignItems="flex-start" wrap="wrap">
            {exportable.length > 0 && (
              <Panel>
                <ExportPanel contentTypes={exportable} />
              </Panel>
            )}
            {importable.length > 0 && (
              <Panel>
                <ImportPanel contentTypes={importable} />
              </Panel>
            )}
          </Flex>
        )}
      </Layouts.Content>
    </Page.Main>
  );
};

export default TransferPage;
