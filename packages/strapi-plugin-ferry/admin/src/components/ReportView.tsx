import * as React from 'react';

import { Badge, Box, Flex, Typography } from '@strapi/design-system';
import { useIntl } from 'react-intl';

import type { Report } from '../api';
import { useT } from '../utils/translations';

/**
 * The dry run, on screen.
 *
 * The point of the whole feature is here: before anything is written, say what
 * will happen in terms a person can check - how many rows, which ones, and
 * every link that leads nowhere with the row number it came from. An import
 * tool that only reports afterwards is asking to be trusted; this one is asking
 * to be read.
 */

const Count = ({ label, value, tone }: { label: string; value: number; tone?: string }) => {
  const { formatNumber } = useIntl();

  return (
    <Flex direction="column" gap={1} alignItems="flex-start">
      <Typography variant="beta" textColor={value > 0 ? tone : 'neutral500'}>
        {formatNumber(value)}
      </Typography>
      <Typography variant="pi" textColor="neutral600">
        {label}
      </Typography>
    </Flex>
  );
};

export const ReportView = ({ report }: { report: Report }) => {
  const { formatList } = useIntl();
  const t = useT();
  const failures = report.rows.filter((row) => row.outcome === 'error');

  // A summary line for the badge, in the order that matters when scanning it.
  const summaryParts = [
    report.created > 0
      ? t('report.summary.create', '{count, number} to create', { count: report.created })
      : null,
    report.updated > 0
      ? t('report.summary.update', '{count, number} to update', { count: report.updated })
      : null,
    report.skipped > 0
      ? t('report.summary.skip', '{count, number} skipped', { count: report.skipped })
      : null,
    report.errored > 0
      ? t('report.summary.error', '{count, number} failed', { count: report.errored })
      : null,
  ].filter((part): part is string => part !== null);
  const summary =
    summaryParts.length > 0
      ? formatList(summaryParts, { type: 'conjunction' })
      : t('report.summary.nothing', 'nothing to do');

  return (
    <Flex direction="column" gap={4} alignItems="stretch">
      <Box
        padding={4}
        hasRadius
        background="neutral0"
        borderColor="neutral200"
        borderWidth="1px"
        borderStyle="solid"
      >
        <Flex justifyContent="space-between" alignItems="center" paddingBottom={3}>
          <Typography variant="delta">
            {report.applied
              ? t('report.title.applied', 'Imported')
              : t('report.title.dryRun', 'Dry run - nothing written yet')}
          </Typography>
          <Badge>{summary}</Badge>
        </Flex>

        <Flex gap={8} wrap="wrap">
          <Count
            label={t('report.count.total', 'in the file')}
            value={report.total}
            tone="neutral800"
          />
          <Count
            label={t('report.count.created', 'to create')}
            value={report.created}
            tone="success600"
          />
          <Count
            label={t('report.count.updated', 'to update')}
            value={report.updated}
            tone="primary600"
          />
          <Count
            label={t('report.count.skipped', 'skipped')}
            value={report.skipped}
            tone="neutral600"
          />
          <Count
            label={t('report.count.errored', 'failed')}
            value={report.errored}
            tone="danger600"
          />
        </Flex>
      </Box>

      {report.warnings.map((warning, index) => (
        <Box
          key={index}
          padding={3}
          hasRadius
          background="warning100"
          borderColor="warning200"
          borderWidth="1px"
          borderStyle="solid"
        >
          <Typography variant="pi" textColor="warning700">
            {warning}
          </Typography>
        </Box>
      ))}

      {report.unresolved.length > 0 && (
        <Box
          padding={4}
          hasRadius
          background="neutral0"
          borderColor="warning200"
          borderWidth="1px"
          borderStyle="solid"
        >
          <Typography variant="delta">
            {t('report.unresolved.title', 'Relations that point at nothing')}
          </Typography>
          <Box paddingTop={1} paddingBottom={3}>
            <Typography variant="pi" textColor="neutral600">
              {t(
                'report.unresolved.description',
                'These targets are neither in the file nor in this environment. With "drop the link" the rows still import without them; with "refuse the import" nothing is written at all.'
              )}
            </Typography>
          </Box>

          <Flex direction="column" gap={2} alignItems="stretch">
            {report.unresolved.slice(0, 25).map((entry, index) => (
              <Flex key={index} gap={3} alignItems="baseline" wrap="wrap">
                <Badge>{t('report.row', 'row {row}', { row: entry.row })}</Badge>
                <Typography variant="omega" fontWeight="bold">
                  {entry.field}
                </Typography>
                <Typography variant="pi" textColor="neutral600">
                  {entry.target}
                </Typography>
                <Typography variant="pi" textColor="danger600">
                  {entry.keys.join(', ')}
                </Typography>
              </Flex>
            ))}
            {report.unresolved.length > 25 && (
              <Typography variant="pi" textColor="neutral600">
                {t('report.more', 'and {count, number} more', {
                  count: report.unresolved.length - 25,
                })}
              </Typography>
            )}
          </Flex>
        </Box>
      )}

      {failures.length > 0 && (
        <Box
          padding={4}
          hasRadius
          background="neutral0"
          borderColor="danger200"
          borderWidth="1px"
          borderStyle="solid"
        >
          <Typography variant="delta" textColor="danger600">
            {t('report.failures.title', 'Rows that failed')}
          </Typography>
          <Box paddingTop={2}>
            <Flex direction="column" gap={2} alignItems="stretch">
              {failures.slice(0, 25).map((row) => (
                <Flex key={row.row} gap={3} alignItems="baseline" wrap="wrap">
                  <Badge>{t('report.row', 'row {row}', { row: row.row })}</Badge>
                  <Typography variant="pi" textColor="neutral600">
                    {row.documentId ?? t('report.noDocumentId', 'no documentId')}
                  </Typography>
                  <Typography variant="pi" textColor="danger600">
                    {row.message}
                  </Typography>
                </Flex>
              ))}
            </Flex>
          </Box>
        </Box>
      )}
    </Flex>
  );
};

export default ReportView;
