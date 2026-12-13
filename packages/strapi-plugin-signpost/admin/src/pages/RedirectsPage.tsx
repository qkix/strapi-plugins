import * as React from 'react';

import {
  ConfirmDialog,
  Layouts,
  Page,
  Pagination,
  SearchInput,
  useFetchClient,
  useNotification,
  useQueryParams,
  useRBAC,
} from '@strapi/admin/strapi-admin';
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Dialog,
  EmptyStateLayout,
  Flex,
  IconButton,
  SingleSelect,
  SingleSelectOption,
  Switch,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  Typography,
  VisuallyHidden,
} from '@strapi/design-system';
import { Download, Pencil, Plus, Trash, Upload } from '@strapi/icons';

import { messageOf, routes, saveFile } from '../api';
import type { Redirect } from '../api';
import { ImportDialog } from '../components/ImportDialog';
import { RedirectDialog } from '../components/RedirectDialog';
import { PLUGIN_ID } from '../pluginId';

const PAGE_SIZE = 20;
const PERMISSIONS = {
  manage: [{ action: `plugin::${PLUGIN_ID}.manage`, subject: null }],
};
const ORIGINS: Record<Redirect['origin'], string> = {
  manual: 'Added by hand',
  automatic: 'Page moved',
  import: 'Imported',
};

interface Query {
  _q?: string;
  origin?: string;
  enabled?: string;
  page?: string;
  pageSize?: string;
}

const Address = ({ children }: { children: string }) => (
  // Cells do not wrap, and an address can be as long as it likes.
  <Typography
    textColor="neutral800"
    style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', display: 'block', minWidth: '12rem' }}
  >
    {children}
  </Typography>
);

const RedirectsPage = () => {
  const { get, post, put } = useFetchClient();
  const { toggleNotification } = useNotification();
  const { allowedActions } = useRBAC(PERMISSIONS);
  const canManage = Boolean(allowedActions.canManage);
  const [{ query }, setQuery] = useQueryParams<Query>();

  const [rows, setRows] = React.useState<Redirect[] | null>(null);
  const [meta, setMeta] = React.useState({ pageCount: 0, total: 0 });
  const [failed, setFailed] = React.useState(false);
  const [version, setVersion] = React.useState(0);
  const [selected, setSelected] = React.useState<number[]>([]);
  const [editing, setEditing] = React.useState<Redirect | 'new' | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [deleting, setDeleting] = React.useState<number[] | null>(null);

  const { _q: search, origin, enabled, page, pageSize } = query ?? {};
  const isFiltered = Boolean(search || origin || enabled);
  const reload = () => setVersion((current) => current + 1);

  React.useEffect(() => {
    // Filters can be changed faster than they are answered.
    let current = true;
    get<{ data: Redirect[]; meta: { pageCount: number; total: number } }>(routes.list, {
      params: {
        ...(search ? { search } : {}),
        ...(origin ? { origin } : {}),
        ...(enabled ? { enabled } : {}),
        page: page ?? 1,
        pageSize: pageSize ?? PAGE_SIZE,
      },
    })
      .then(({ data }) => {
        if (!current) return;
        // The last row of the last page was deleted.
        if (data.data.length === 0 && data.meta.total > 0) {
          setQuery({ ...query, page: String(data.meta.pageCount) });
          return;
        }
        setRows(data.data);
        setMeta(data.meta);
        setSelected([]);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [get, search, origin, enabled, page, pageSize, version]);

  const filterBy = (change: Query) => setQuery({ ...query, ...change, page: undefined });
  const fail = (error: unknown, fallback: string) =>
    toggleNotification({ type: 'danger', message: messageOf(error, fallback) });

  const toggle = async (row: Redirect) => {
    try {
      await put(routes.one(row.id), { enabled: !row.enabled });
    } catch (error) {
      fail(error, 'Could not change the redirect.');
    }
    reload();
  };

  const remove = async () => {
    try {
      await post(routes.delete, { ids: deleting });
    } catch (error) {
      fail(error, 'Could not delete.');
    }
    setDeleting(null);
    reload();
  };

  const exportCsv = async () => {
    try {
      const { data } = await get<{ data: string }>(routes.export);
      saveFile(data.data, 'redirects.csv');
    } catch (error) {
      fail(error, 'Could not export the redirects.');
    }
  };

  if (failed) return <Page.Error />;
  if (!rows) return <Page.Loading />;

  const all = rows.length > 0 && selected.length === rows.length;

  return (
    <Page.Main>
      <Page.Title>Redirects</Page.Title>
      <Layouts.Header
        title="Redirects"
        subtitle="Old addresses, and where they lead now"
        primaryAction={
          <Flex gap={2} wrap="wrap">
            <Button
              variant="tertiary"
              startIcon={<Download />}
              disabled={meta.total === 0 && !isFiltered}
              onClick={exportCsv}
            >
              Export CSV
            </Button>
            {canManage ? (
              <>
                <Button
                  variant="secondary"
                  startIcon={<Upload />}
                  onClick={() => setImporting(true)}
                >
                  Import CSV
                </Button>
                <Button startIcon={<Plus />} onClick={() => setEditing('new')}>
                  Add redirect
                </Button>
              </>
            ) : null}
          </Flex>
        }
      />
      <Layouts.Action
        startActions={
          <>
            <SearchInput label="Search addresses" placeholder="Search addresses" />
            <SingleSelect
              aria-label="Where it came from"
              placeholder="Any origin"
              value={origin ?? null}
              onClear={() => filterBy({ origin: undefined })}
              onChange={(value) => filterBy({ origin: String(value) })}
            >
              {Object.entries(ORIGINS).map(([value, label]) => (
                <SingleSelectOption key={value} value={value}>
                  {label}
                </SingleSelectOption>
              ))}
            </SingleSelect>
            <SingleSelect
              aria-label="On or off"
              placeholder="On and off"
              value={enabled ?? null}
              onClear={() => filterBy({ enabled: undefined })}
              onChange={(value) => filterBy({ enabled: String(value) })}
            >
              <SingleSelectOption value="true">On</SingleSelectOption>
              <SingleSelectOption value="false">Off</SingleSelectOption>
            </SingleSelect>
          </>
        }
        endActions={
          selected.length > 0 ? (
            <Button
              variant="danger-light"
              startIcon={<Trash />}
              onClick={() => setDeleting(selected)}
            >
              Delete {selected.length}
            </Button>
          ) : null
        }
      />
      <Layouts.Content>
        {rows.length === 0 ? (
          <EmptyStateLayout
            content={isFiltered ? 'Nothing matches.' : 'No redirects yet.'}
            action={
              canManage && !isFiltered ? (
                <Button variant="secondary" startIcon={<Plus />} onClick={() => setEditing('new')}>
                  Add redirect
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table colCount={canManage ? 7 : 5} rowCount={rows.length + 1}>
              <Thead>
                <Tr>
                  {canManage ? (
                    <Th>
                      <Checkbox
                        aria-label="Select all on this page"
                        checked={all ? true : selected.length > 0 ? 'indeterminate' : false}
                        onCheckedChange={() => setSelected(all ? [] : rows.map(({ id }) => id))}
                      />
                    </Th>
                  ) : null}
                  {['Old address', 'New address', 'Type', 'Origin', 'On'].map((name) => (
                    <Th key={name}>
                      <Typography variant="sigma">{name}</Typography>
                    </Th>
                  ))}
                  {canManage ? (
                    <Th>
                      <VisuallyHidden>Actions</VisuallyHidden>
                    </Th>
                  ) : null}
                </Tr>
              </Thead>
              <Tbody>
                {rows.map((row) => (
                  <Tr key={row.id}>
                    {canManage ? (
                      <Td>
                        <Checkbox
                          aria-label={`Select ${row.source}`}
                          checked={selected.includes(row.id)}
                          onCheckedChange={() =>
                            setSelected(
                              selected.includes(row.id)
                                ? selected.filter((id) => id !== row.id)
                                : [...selected, row.id]
                            )
                          }
                        />
                      </Td>
                    ) : null}
                    <Td>
                      <Address>{row.source}</Address>
                    </Td>
                    <Td>
                      <Address>{row.target}</Address>
                      {row.endsAt ? (
                        <Typography
                          variant="pi"
                          textColor="neutral600"
                          style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}
                        >
                          which leads to {row.endsAt}
                        </Typography>
                      ) : null}
                    </Td>
                    <Td>
                      <Badge>{row.status === 301 ? 'Permanent' : 'Temporary'}</Badge>
                    </Td>
                    <Td>
                      <Typography textColor="neutral800">{ORIGINS[row.origin]}</Typography>
                    </Td>
                    <Td>
                      <Switch
                        aria-label={`Redirect ${row.source}`}
                        checked={row.enabled}
                        disabled={!canManage}
                        onCheckedChange={() => toggle(row)}
                      />
                    </Td>
                    {canManage ? (
                      <Td>
                        <Flex gap={1} justifyContent="flex-end">
                          <IconButton
                            variant="ghost"
                            label={`Edit ${row.source}`}
                            onClick={() => setEditing(row)}
                          >
                            <Pencil />
                          </IconButton>
                          <IconButton
                            variant="ghost"
                            label={`Delete ${row.source}`}
                            onClick={() => setDeleting([row.id])}
                          >
                            <Trash />
                          </IconButton>
                        </Flex>
                      </Td>
                    ) : null}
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

      {editing ? (
        <RedirectDialog
          redirect={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      ) : null}
      {importing ? (
        <ImportDialog
          onClose={() => setImporting(false)}
          onImported={({ added, changed }) => {
            setImporting(false);
            toggleNotification({
              type: 'success',
              message: `Imported: ${added} new, ${changed} changed.`,
            });
            reload();
          }}
        />
      ) : null}
      <Dialog.Root open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <ConfirmDialog onConfirm={remove}>
          {deleting?.length === 1
            ? 'Delete this redirect? The old address will stop working.'
            : `Delete ${deleting?.length} redirects? The old addresses will stop working.`}
        </ConfirmDialog>
      </Dialog.Root>
    </Page.Main>
  );
};

export const ProtectedRedirectsPage = () => (
  <Page.Protect permissions={[{ action: `plugin::${PLUGIN_ID}.read`, subject: null }]}>
    <RedirectsPage />
  </Page.Protect>
);
