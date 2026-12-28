import * as React from 'react';

import {
  Layouts,
  Page,
  Pagination,
  useFetchClient,
  useNotification,
  useQueryParams,
} from '@strapi/admin/strapi-admin';
import {
  Badge,
  Box,
  Button,
  DatePicker,
  EmptyStateLayout,
  Field,
  Flex,
  Link,
  SingleSelect,
  SingleSelectOption,
  Table,
  Tbody,
  Td,
  TextButton,
  Th,
  Thead,
  Tr,
  Typography,
  VisuallyHidden,
} from '@strapi/design-system';
import { Download } from '@strapi/icons';
import { useIntl, type IntlShape } from 'react-intl';
import { NavLink } from 'react-router-dom';

import {
  actionLabel,
  actorKey,
  actorLabel,
  describeDetails,
  entryPath,
  fromPicker,
  isAlarming,
  routes,
  saveCsv,
  startOfDay,
  toPicker,
} from '../activity';
import type { ActivityOptions, ActivityRow } from '../activity';
import { ChangesDialog } from '../components/ChangesDialog';
import type { VersionDiff } from '../components/ChangesDialog';
import { PLUGIN_ID } from '../pluginId';
import { getTranslation } from '../utils/getTranslation';

const PAGE_SIZE = 20;
const SHOWN_VALUES = 3;

/** With seconds: the log is read to put events in order. */
const formatMoment = (iso: string, intl: IntlShape): string =>
  intl.formatDate(new Date(iso), { dateStyle: 'medium', timeStyle: 'medium' });

interface Query {
  actor?: string;
  action?: string;
  contentType?: string;
  from?: string;
  to?: string;
  page?: string;
  pageSize?: string;
}

const Details = ({ details }: { details: ActivityRow['details'] }) => {
  const { formatMessage } = useIntl();
  const [open, setOpen] = React.useState(false);
  const lines = describeDetails(details, formatMessage);
  const hidden = lines.reduce(
    (sum, { values }) => sum + Math.max(values.length - SHOWN_VALUES, 0),
    0
  );

  return (
    <>
      {lines.map(({ label, values }) => (
        // Table cells do not wrap, and a role can be given a hundred permissions.
        <Typography
          key={label}
          variant="pi"
          textColor="neutral600"
          style={{ whiteSpace: 'normal', maxWidth: '48rem' }}
        >
          {formatMessage(
            { id: getTranslation('activity.details.line'), defaultMessage: '{label}: {values}' },
            { label, values: (open ? values : values.slice(0, SHOWN_VALUES)).join(', ') }
          )}
        </Typography>
      ))}
      {hidden > 0 ? (
        <TextButton onClick={() => setOpen(!open)}>
          {open
            ? formatMessage({
                id: getTranslation('activity.details.showLess'),
                defaultMessage: 'Show less',
              })
            : formatMessage(
                {
                  id: getTranslation('activity.details.showMore'),
                  defaultMessage: 'Show {count} more',
                },
                { count: hidden }
              )}
        </TextButton>
      ) : null}
    </>
  );
};

const Subject = ({ row }: { row: ActivityRow }) => {
  const { formatMessage } = useIntl();
  const to = entryPath(row);
  const name =
    row.label ??
    (row.contentType
      ? formatMessage({ id: getTranslation('activity.untitled'), defaultMessage: 'Untitled' })
      : null);
  const kind = [row.contentType?.name, row.locale].filter(Boolean).join(' · ');

  return (
    <Flex direction="column" alignItems="flex-start" gap={1}>
      {name && to ? (
        <Link tag={NavLink} to={to}>
          {name}
        </Link>
      ) : name ? (
        <Typography textColor="neutral800">{name}</Typography>
      ) : null}
      {kind ? (
        <Typography variant="pi" textColor="neutral600">
          {kind}
        </Typography>
      ) : null}
      <Details details={row.details} />
    </Flex>
  );
};

/**
 * Who did what across the whole project.
 *
 * The filters live in the address, so a filtered view can be sent to somebody
 * and survives a reload.
 */
const ActivityPage = () => {
  const { get } = useFetchClient();
  const intl = useIntl();
  const { formatMessage } = intl;
  const { toggleNotification } = useNotification();
  const [{ query }, setQuery] = useQueryParams<Query>();

  const [rows, setRows] = React.useState<ActivityRow[] | null>(null);
  const [meta, setMeta] = React.useState({ pageCount: 0, total: 0 });
  const [options, setOptions] = React.useState<ActivityOptions | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [changes, setChanges] = React.useState<{
    row: ActivityRow;
    diff: VersionDiff | null;
    loading: boolean;
  } | null>(null);

  const { actor, action, contentType, from, to, page, pageSize } = query ?? {};

  const filters = React.useMemo(
    () => ({
      ...(actor ? { actor } : {}),
      ...(action ? { action } : {}),
      ...(contentType ? { contentType } : {}),
      ...(from ? { from: startOfDay(from) } : {}),
      ...(to ? { to: startOfDay(to, 1) } : {}),
    }),
    [actor, action, contentType, from, to]
  );
  const isFiltered = Object.keys(filters).length > 0;

  React.useEffect(() => {
    get<{ data: ActivityOptions }>(routes.options)
      .then(({ data }) => setOptions(data.data))
      .catch(() => setFailed(true));
  }, [get]);

  React.useEffect(() => {
    // Filters can be changed faster than they are answered.
    let current = true;
    get<{ data: ActivityRow[]; meta: { pageCount: number; total: number } }>(routes.list, {
      params: { ...filters, page: page ?? 1, pageSize: pageSize ?? PAGE_SIZE },
    })
      .then(({ data }) => {
        if (!current) return;
        setRows(data.data);
        setMeta(data.meta);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [get, filters, page, pageSize]);

  const filterBy = (change: Query) => setQuery({ ...query, ...change, page: undefined });

  const exportCsv = async () => {
    setExporting(true);
    try {
      const { data } = await get<{
        data: { filename: string; body: string; count: number; truncated: boolean };
      }>(routes.export, { params: filters });
      saveCsv(data.data.body, data.data.filename);
      if (data.data.truncated) {
        toggleNotification({
          type: 'warning',
          message: formatMessage(
            {
              id: getTranslation('activity.export.truncated'),
              defaultMessage:
                'The file holds the newest {count, plural, one {# event} other {# events}}. Pick a shorter period to get the rest.',
            },
            { count: data.data.count }
          ),
        });
      }
    } catch {
      toggleNotification({
        type: 'danger',
        message: formatMessage({
          id: getTranslation('activity.export.error'),
          defaultMessage: 'Could not export the activity log.',
        }),
      });
    } finally {
      setExporting(false);
    }
  };

  const showChanges = async (row: ActivityRow) => {
    setChanges({ row, diff: null, loading: true });
    const diff = await get<{ data: VersionDiff }>(`/${PLUGIN_ID}/versions/${row.versionId}/diff`)
      .then(({ data }) => data.data)
      .catch(() => null);
    setChanges((open) => (open?.row.id === row.id ? { row, diff, loading: false } : open));
  };

  if (failed) return <Page.Error />;
  if (!rows || !options) return <Page.Loading />;

  return (
    <Page.Main>
      <Page.Title>
        {formatMessage({ id: getTranslation('activity.title'), defaultMessage: 'Activity log' })}
      </Page.Title>
      <Layouts.Header
        title={formatMessage({
          id: getTranslation('activity.title'),
          defaultMessage: 'Activity log',
        })}
        subtitle={formatMessage({
          id: getTranslation('activity.subtitle'),
          defaultMessage: 'Who did what, and when',
        })}
        primaryAction={
          <Button
            variant="secondary"
            startIcon={<Download />}
            loading={exporting}
            disabled={meta.total === 0}
            onClick={exportCsv}
          >
            {formatMessage({ id: getTranslation('activity.export'), defaultMessage: 'Export CSV' })}
          </Button>
        }
      />
      <Layouts.Content>
        <Flex gap={4} paddingBottom={4} alignItems="flex-end" wrap="wrap">
          <Field.Root name="activity-actor" width="20rem">
            <Field.Label>
              {formatMessage({ id: getTranslation('activity.filter.who'), defaultMessage: 'Who' })}
            </Field.Label>
            <SingleSelect
              placeholder={formatMessage({
                id: getTranslation('activity.filter.anyone'),
                defaultMessage: 'Anyone',
              })}
              value={actor ?? null}
              onClear={() => filterBy({ actor: undefined })}
              onChange={(value) => filterBy({ actor: String(value) })}
            >
              {options.actors.map((option) => (
                <SingleSelectOption key={actorKey(option)} value={actorKey(option)}>
                  {actorLabel(option, formatMessage)}
                </SingleSelectOption>
              ))}
            </SingleSelect>
          </Field.Root>
          <Field.Root name="activity-action" width="20rem">
            <Field.Label>
              {formatMessage({
                id: getTranslation('activity.filter.action'),
                defaultMessage: 'Action',
              })}
            </Field.Label>
            <SingleSelect
              placeholder={formatMessage({
                id: getTranslation('activity.filter.anything'),
                defaultMessage: 'Anything',
              })}
              value={action ?? null}
              onClear={() => filterBy({ action: undefined })}
              onChange={(value) => filterBy({ action: String(value) })}
            >
              {options.actions.map((option) => (
                <SingleSelectOption key={option} value={option}>
                  {actionLabel(option, formatMessage)}
                </SingleSelectOption>
              ))}
            </SingleSelect>
          </Field.Root>
          <Field.Root name="activity-type" width="20rem">
            <Field.Label>
              {formatMessage({
                id: getTranslation('activity.filter.contentType'),
                defaultMessage: 'Content type',
              })}
            </Field.Label>
            <SingleSelect
              placeholder={formatMessage({
                id: getTranslation('activity.filter.anyType'),
                defaultMessage: 'Any type',
              })}
              value={contentType ?? null}
              onClear={() => filterBy({ contentType: undefined })}
              onChange={(value) => filterBy({ contentType: String(value) })}
            >
              {options.contentTypes.map((option) => (
                <SingleSelectOption key={option.uid} value={option.uid}>
                  {option.name}
                </SingleSelectOption>
              ))}
            </SingleSelect>
          </Field.Root>
          <Field.Root name="activity-from">
            <Field.Label>
              {formatMessage({
                id: getTranslation('activity.filter.from'),
                defaultMessage: 'From',
              })}
            </Field.Label>
            <DatePicker
              value={from ? toPicker(from) : undefined}
              onClear={() => filterBy({ from: undefined })}
              onChange={(date) => filterBy({ from: date ? fromPicker(date) : undefined })}
            />
          </Field.Root>
          <Field.Root name="activity-to">
            <Field.Label>
              {formatMessage({
                id: getTranslation('activity.filter.until'),
                defaultMessage: 'Until',
              })}
            </Field.Label>
            <DatePicker
              value={to ? toPicker(to) : undefined}
              onClear={() => filterBy({ to: undefined })}
              onChange={(date) => filterBy({ to: date ? fromPicker(date) : undefined })}
            />
          </Field.Root>
        </Flex>

        {rows.length === 0 ? (
          <EmptyStateLayout
            content={
              isFiltered
                ? formatMessage({
                    id: getTranslation('activity.empty.filtered'),
                    defaultMessage: 'Nothing matches these filters.',
                  })
                : formatMessage({
                    id: getTranslation('activity.empty'),
                    defaultMessage: 'Nothing has happened since the log was switched on.',
                  })
            }
          />
        ) : (
          <>
            <Table colCount={5} rowCount={rows.length + 1}>
              <Thead>
                <Tr>
                  {[
                    formatMessage({
                      id: getTranslation('activity.column.when'),
                      defaultMessage: 'When',
                    }),
                    formatMessage({
                      id: getTranslation('activity.column.who'),
                      defaultMessage: 'Who',
                    }),
                    formatMessage({
                      id: getTranslation('activity.column.action'),
                      defaultMessage: 'Action',
                    }),
                    formatMessage({
                      id: getTranslation('activity.column.what'),
                      defaultMessage: 'What',
                    }),
                  ].map((name) => (
                    <Th key={name}>
                      <Typography variant="sigma">{name}</Typography>
                    </Th>
                  ))}
                  <Th>
                    <VisuallyHidden>
                      {formatMessage({
                        id: getTranslation('activity.column.changes'),
                        defaultMessage: 'Changes',
                      })}
                    </VisuallyHidden>
                  </Th>
                </Tr>
              </Thead>
              <Tbody>
                {rows.map((row) => (
                  <Tr key={row.id}>
                    <Td>
                      <Typography textColor="neutral800">
                        {formatMoment(row.createdAt, intl)}
                      </Typography>
                    </Td>
                    <Td>
                      <Typography textColor="neutral800">
                        {actorLabel(row.actor, formatMessage)}
                      </Typography>
                      {row.source === 'mcp' ? (
                        <Typography variant="pi" textColor="neutral600" tag="p">
                          {formatMessage({
                            id: getTranslation('activity.viaMcp'),
                            defaultMessage: 'through an AI client',
                          })}
                        </Typography>
                      ) : null}
                    </Td>
                    <Td>
                      <Badge
                        backgroundColor={isAlarming(row.action) ? 'danger100' : 'neutral150'}
                        textColor={isAlarming(row.action) ? 'danger700' : 'neutral700'}
                      >
                        {actionLabel(row.action, formatMessage)}
                      </Badge>
                    </Td>
                    <Td>
                      <Subject row={row} />
                    </Td>
                    <Td>
                      {row.versionId ? (
                        <TextButton onClick={() => showChanges(row)}>
                          {formatMessage({
                            id: getTranslation('changes.open'),
                            defaultMessage: 'What changed',
                          })}
                        </TextButton>
                      ) : null}
                    </Td>
                  </Tr>
                ))}
              </Tbody>
            </Table>
            <Box paddingTop={4}>
              <Pagination.Root
                pageCount={meta.pageCount}
                total={meta.total}
                defaultPageSize={PAGE_SIZE}
              >
                <Pagination.PageSize options={['20', '50', '100']} />
                <Pagination.Links />
              </Pagination.Root>
            </Box>
          </>
        )}
      </Layouts.Content>

      {changes ? (
        <ChangesDialog
          diff={changes.diff}
          loading={changes.loading}
          subject={formatMessage(
            { id: getTranslation('activity.changes.subject'), defaultMessage: '{label} · {when}' },
            {
              label:
                changes.row.label ??
                formatMessage({
                  id: getTranslation('activity.untitled'),
                  defaultMessage: 'Untitled',
                }),
              when: formatMoment(changes.row.createdAt, intl),
            }
          )}
          failure={formatMessage({
            id: getTranslation('activity.changes.failure'),
            defaultMessage: 'Your role may not open this entry, so its changes are not shown.',
          })}
          onClose={() => setChanges(null)}
        />
      ) : null}
    </Page.Main>
  );
};

export const ProtectedActivityPage = () => (
  <Page.Protect permissions={[{ action: `plugin::${PLUGIN_ID}.activity.read`, subject: null }]}>
    <ActivityPage />
  </Page.Protect>
);
