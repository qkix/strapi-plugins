import * as React from 'react';

import { useFetchClient } from '@strapi/admin/strapi-admin';
import {
  Badge,
  Box,
  Button,
  Dialog,
  Divider,
  Flex,
  IconButton,
  Loader,
  TextButton,
  Typography,
} from '@strapi/design-system';
import { Pin } from '@strapi/icons';
import { useIntl, type IntlShape, type MessageDescriptor } from 'react-intl';

import { ChangesDialog, type VersionDiff } from './ChangesDialog';

import type { RelationRef } from '../diffRegistry';

import { PLUGIN_ID } from '../pluginId';
import { getTranslation } from '../utils/getTranslation';

interface VersionRow {
  id: number;
  locale: string | null;
  status: 'draft' | 'published' | 'modified';
  /** The entry's title at that point, so a row says what is inside it. */
  label: string | null;
  origin: string;
  pinned: boolean;
  createdAt: string;
  user: { id: number; name: string } | null;
}

interface RestorePreview {
  fieldsToRestore: string[];
  fieldsKeptAsIs: string[];
  fieldsDropped: string[];
  crossLocaleFields: string[];
  unsupportedFields: string[];
  brokenRelations: RelationRef[];
  missingMedia: RelationRef[];
  affectedLocales: string[];
}

/**
 * The warning about targets a restore cannot bring back.
 *
 * Named where the version recorded a name, because "2 linked items no longer
 * exist" leaves an editor with no way to find out which two - the answer is
 * precisely what deletion took away. Versions written before Rewind stored
 * names fall back to the count.
 */
const missingTargets = (preview: RestorePreview, intl: IntlShape): string => {
  const refs = [...preview.brokenRelations, ...preview.missingMedia];
  const named = refs.map((ref) => ref.label).filter(Boolean) as string[];

  if (named.length === 0) {
    return intl.formatMessage(
      {
        id: getTranslation('restore.missing.unnamed'),
        defaultMessage:
          '{count, plural, one {# linked item no longer exists and will be left out.} other {# linked items no longer exist and will be left out.}}',
      },
      { count: refs.length }
    );
  }

  const unnamed = refs.length - named.length;
  const names = intl.formatList(
    unnamed
      ? [
          ...named,
          intl.formatMessage(
            { id: getTranslation('list.more'), defaultMessage: '{count} more' },
            { count: unnamed }
          ),
        ]
      : named,
    { type: unnamed ? 'conjunction' : 'unit' }
  );
  return intl.formatMessage(
    {
      id: getTranslation('restore.missing.named'),
      defaultMessage:
        '{count, plural, one {{names} no longer exists and will be left out.} other {{names} no longer exist and will be left out.}}',
    },
    { count: refs.length, names }
  );
};

/**
 * What each origin is called in the panel.
 *
 * These name what happened to the document, not what the plugin did. "Replaced
 * by restore" in particular: that version holds the state a restore was about
 * to overwrite, so it is the undo point for that restore - "Before restore"
 * read as a moment in time rather than a state you can go back to.
 */
const ORIGIN_LABEL: Record<string, MessageDescriptor> = {
  create: { id: getTranslation('origin.create'), defaultMessage: 'Created' },
  update: { id: getTranslation('origin.update'), defaultMessage: 'Edited' },
  clone: { id: getTranslation('origin.clone'), defaultMessage: 'Cloned' },
  publish: { id: getTranslation('origin.publish'), defaultMessage: 'Published' },
  unpublish: { id: getTranslation('origin.unpublish'), defaultMessage: 'Unpublished' },
  discardDraft: { id: getTranslation('origin.discardDraft'), defaultMessage: 'Draft discarded' },
  restore: { id: getTranslation('origin.restore'), defaultMessage: 'Replaced by restore' },
};

const originLabel = (origin: string, intl: IntlShape): string =>
  ORIGIN_LABEL[origin] ? intl.formatMessage(ORIGIN_LABEL[origin]) : origin;

/**
 * Anchors are shown in a stronger colour: they are the points an editor
 * navigates by, and the ones that survive both deduplication and thinning.
 */
const ANCHOR_ORIGINS = new Set(['publish', 'unpublish', 'discardDraft', 'restore']);

const PAGE_SIZE = 10;

/**
 * How a version reads when it is named rather than shown as a row - in the
 * comparison dropdown, and as the fixed end of that comparison.
 */
const describe = (version: { origin: string; createdAt: string }, intl: IntlShape): string =>
  intl.formatMessage(
    { id: getTranslation('version.name'), defaultMessage: '{origin} · {when}' },
    { origin: originLabel(version.origin, intl), when: formatWhen(version.createdAt, intl) }
  );

/** Relative for the last day, in the admin's language; a full date after that. */
const formatWhen = (iso: string, intl: IntlShape): string => {
  const date = new Date(iso);
  const minutes = Math.round((Date.now() - date.getTime()) / 60_000);

  if (minutes < 1) {
    return intl.formatMessage({ id: getTranslation('time.justNow'), defaultMessage: 'just now' });
  }
  if (minutes < 60) return intl.formatRelativeTime(-minutes, 'minute');
  if (minutes < 60 * 24) return intl.formatRelativeTime(-Math.round(minutes / 60), 'hour');
  return intl.formatDate(date, { dateStyle: 'medium', timeStyle: 'short' });
};

const PanelContent = ({
  model,
  documentId,
  /**
   * Changes whenever the Content Manager re-reads the document, which is what
   * it does after a save. Used purely as a refresh signal: without it the panel
   * fetches once on mount and then quietly goes stale, so the version you just
   * created by saving does not show up until the page is reloaded.
   */
  updatedAt,
}: {
  model: string;
  documentId: string;
  updatedAt?: string;
}) => {
  const { get, post, put } = useFetchClient();
  const intl = useIntl();
  const { formatMessage } = intl;

  const [versions, setVersions] = React.useState<VersionRow[]>([]);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [pending, setPending] = React.useState<{
    version: VersionRow;
    preview: RestorePreview;
  } | null>(null);
  const [restoring, setRestoring] = React.useState(false);

  /** The version the diff was opened from; null when the dialog is closed. */
  const [changesFor, setChangesFor] = React.useState<VersionRow | null>(null);
  /** The other end of the comparison; null means the version before it. */
  const [changesAgainst, setChangesAgainst] = React.useState<number | null>(null);
  const [changes, setChanges] = React.useState<VersionDiff | null>(null);
  const [changesLoading, setChangesLoading] = React.useState(false);

  const load = React.useCallback(
    async (nextPage: number) => {
      setLoading(true);
      setError(null);
      try {
        const { data } = await get<{
          data: VersionRow[];
          meta: { total: number };
        }>(`/${PLUGIN_ID}/versions`, {
          params: {
            contentType: model,
            documentId,
            page: nextPage,
            pageSize: PAGE_SIZE,
          },
        });
        setVersions((rows) => (nextPage === 1 ? data.data : [...rows, ...data.data]));
        setTotal(data.meta.total);
        setPage(nextPage);
      } catch {
        setError(
          formatMessage({
            id: getTranslation('panel.error.load'),
            defaultMessage: 'Could not load the history for this document.',
          })
        );
      } finally {
        setLoading(false);
      }
    },
    [get, model, documentId, formatMessage]
  );

  React.useEffect(() => {
    load(1);
  }, [load, updatedAt]);

  const loadDiff = async (version: VersionRow, againstId: number | null) => {
    setChangesLoading(true);
    setChanges(null);
    try {
      const { data } = await get<{ data: VersionDiff }>(
        `/${PLUGIN_ID}/versions/${version.id}/diff`,
        againstId === null ? undefined : { params: { against: againstId } }
      );
      setChanges(data.data);
    } catch {
      setChanges(null);
    } finally {
      setChangesLoading(false);
    }
  };

  const showChanges = (version: VersionRow) => {
    setChangesFor(version);
    setChangesAgainst(null);
    void loadDiff(version, null);
  };

  const compareWith = (againstId: number | null) => {
    if (!changesFor) return;
    setChangesAgainst(againstId);
    void loadDiff(changesFor, againstId);
  };

  /**
   * Optimistic, and reverted on failure.
   *
   * Pinning has no visible consequence until a prune runs weeks later, so a
   * spinner on the button would be the only feedback there is - and a pin that
   * waits for a round trip before it looks pinned reads as a broken button.
   */
  const togglePin = async (version: VersionRow) => {
    const pinned = !version.pinned;

    setVersions((rows) => rows.map((row) => (row.id === version.id ? { ...row, pinned } : row)));

    try {
      await put(`/${PLUGIN_ID}/versions/${version.id}/pin`, { pinned });
    } catch {
      setVersions((rows) =>
        rows.map((row) => (row.id === version.id ? { ...row, pinned: !pinned } : row))
      );
      setError(
        pinned
          ? formatMessage({
              id: getTranslation('panel.error.pin'),
              defaultMessage: 'Could not pin that version.',
            })
          : formatMessage({
              id: getTranslation('panel.error.unpin'),
              defaultMessage: 'Could not unpin that version.',
            })
      );
    }
  };

  const askToRestore = async (version: VersionRow) => {
    try {
      const { data } = await get<{ data: RestorePreview }>(
        `/${PLUGIN_ID}/versions/${version.id}/preview`
      );
      setPending({ version, preview: data.data });
    } catch (cause) {
      // "You may not edit: notes" helps; a made-up reason would not. It comes
      // from the server as plain text, so it is shown in the server's words.
      const refusal = cause as { status?: number; message?: string };
      setError(
        refusal.status === 403 && refusal.message
          ? refusal.message
          : formatMessage({
              id: getTranslation('panel.error.preview'),
              defaultMessage: 'Could not work out what restoring this version would change.',
            })
      );
    }
  };

  const confirmRestore = async () => {
    if (!pending) return;
    setRestoring(true);
    try {
      await post(`/${PLUGIN_ID}/versions/${pending.version.id}/restore`, {});
      // The edit view holds the old values in its own form state, so the
      // document has to be re-read rather than merely re-rendered.
      window.location.reload();
    } catch {
      setError(
        formatMessage({
          id: getTranslation('panel.error.restore'),
          defaultMessage: 'The restore failed. Nothing was changed.',
        })
      );
      setRestoring(false);
      setPending(null);
    }
  };

  if (loading && versions.length === 0) {
    return (
      <Flex justifyContent="center" padding={4}>
        <Loader small>
          {formatMessage({
            id: getTranslation('panel.loading'),
            defaultMessage: 'Loading history',
          })}
        </Loader>
      </Flex>
    );
  }

  if (error && versions.length === 0) {
    return (
      <Typography variant="pi" textColor="danger600">
        {error}
      </Typography>
    );
  }

  if (versions.length === 0) {
    return (
      <Typography variant="pi" textColor="neutral600">
        {formatMessage({
          id: getTranslation('panel.empty'),
          defaultMessage:
            'No versions yet. The next time this document is saved, a version will appear here.',
        })}
      </Typography>
    );
  }

  return (
    <Flex direction="column" alignItems="stretch" gap={2} width="100%">
      {versions.map((version) => (
        <Box key={version.id} paddingBottom={2}>
          <Flex justifyContent="space-between" alignItems="center" gap={2}>
            {/*
              minWidth 0 is what makes the title truncate instead of growing:
              a flex child defaults to min-width auto, so a long title widens
              this column and pushes the Restore button out of the panel.
            */}
            <Flex direction="column" alignItems="flex-start" gap={1} grow={1} minWidth={0}>
              <Flex gap={2} alignItems="center">
                <Badge
                  backgroundColor={ANCHOR_ORIGINS.has(version.origin) ? 'primary100' : 'neutral150'}
                  textColor={ANCHOR_ORIGINS.has(version.origin) ? 'primary600' : 'neutral600'}
                >
                  {originLabel(version.origin, intl)}
                </Badge>
                {version.locale ? (
                  <Typography variant="pi" textColor="neutral500">
                    {version.locale}
                  </Typography>
                ) : null}
              </Flex>
              {version.label ? (
                <Box width="100%">
                  <Typography variant="omega" textColor="neutral800" ellipsis>
                    {version.label}
                  </Typography>
                </Box>
              ) : null}
              <Typography variant="pi" textColor="neutral600">
                {version.user
                  ? formatMessage(
                      { id: getTranslation('version.meta'), defaultMessage: '{when} · {user}' },
                      { when: formatWhen(version.createdAt, intl), user: version.user.name }
                    )
                  : formatWhen(version.createdAt, intl)}
              </Typography>
              {/*
                The pin icon alone says this in colour, on sixteen pixels. That
                is not enough on its own - not for a glance down a list of ten
                rows, and not for anyone who does not separate those two colours
                - so the state is spelled out here as well.

                On its own line rather than appended to the one above. The panel
                is narrow enough that a date, a name and " · Pinned" do not fit
                on one line, and the wrap put the separator at the end of the
                previous line with nothing after it.
              */}
              {version.pinned ? (
                <Typography variant="pi" textColor="primary600" fontWeight="bold">
                  {formatMessage({
                    id: getTranslation('version.pinned'),
                    defaultMessage: 'Pinned',
                  })}
                </Typography>
              ) : null}
              <TextButton onClick={() => showChanges(version)}>
                {formatMessage({
                  id: getTranslation('changes.open'),
                  defaultMessage: 'What changed',
                })}
              </TextButton>
            </Flex>

            <Flex shrink={0} gap={1} alignItems="center">
              <IconButton
                size="S"
                variant="ghost"
                label={
                  version.pinned
                    ? formatMessage({
                        id: getTranslation('version.unpin'),
                        defaultMessage: 'Unpin this version, so tidying up can remove it',
                      })
                    : formatMessage({
                        id: getTranslation('version.pin'),
                        defaultMessage: 'Pin this version, so tidying up never removes it',
                      })
                }
                onClick={() => togglePin(version)}
              >
                <Pin fill={version.pinned ? 'primary600' : 'neutral500'} />
              </IconButton>
              <Button size="S" variant="tertiary" onClick={() => askToRestore(version)}>
                {formatMessage({
                  id: getTranslation('version.restore'),
                  defaultMessage: 'Restore',
                })}
              </Button>
            </Flex>
          </Flex>
          <Box paddingTop={2}>
            <Divider />
          </Box>
        </Box>
      ))}

      {versions.length < total ? (
        <Button size="S" variant="tertiary" loading={loading} onClick={() => load(page + 1)}>
          {formatMessage({
            id: getTranslation('panel.showOlder'),
            defaultMessage: 'Show older versions',
          })}
        </Button>
      ) : null}

      {error ? (
        <Typography variant="pi" textColor="danger600">
          {error}
        </Typography>
      ) : null}

      {changesFor ? (
        <ChangesDialog
          diff={changes}
          loading={changesLoading}
          subject={describe(changesFor, intl)}
          options={versions
            .filter((version) => version.id !== changesFor.id)
            .map((version) => ({ id: version.id, name: describe(version, intl) }))}
          againstId={changesAgainst}
          onChangeAgainst={compareWith}
          hasUnloadedVersions={versions.length < total}
          onClose={() => setChangesFor(null)}
        />
      ) : null}

      <Dialog.Root open={pending !== null} onOpenChange={() => setPending(null)}>
        <Dialog.Content>
          <Dialog.Header>
            {formatMessage({
              id: getTranslation('restore.title'),
              defaultMessage: 'Restore this version?',
            })}
          </Dialog.Header>
          <Dialog.Body>
            <Flex direction="column" alignItems="flex-start" gap={2}>
              <Typography>
                {formatMessage({
                  id: getTranslation('restore.body'),
                  defaultMessage:
                    'The current draft is saved as a version first, so this can be undone. The published version is not touched.',
                })}
              </Typography>

              {pending?.preview.crossLocaleFields.length ? (
                <Typography textColor="danger600">
                  {formatMessage(
                    {
                      id: getTranslation('restore.crossLocale'),
                      defaultMessage:
                        '{count, plural, one {{fields} is not translated per locale, so restoring it changes {localeCount, plural, one {# locale} other {# locales}} at once: {locales}.} other {{fields} are not translated per locale, so restoring them changes {localeCount, plural, one {# locale} other {# locales}} at once: {locales}.}}',
                    },
                    {
                      count: pending.preview.crossLocaleFields.length,
                      fields: intl.formatList(pending.preview.crossLocaleFields, { type: 'unit' }),
                      localeCount: pending.preview.affectedLocales.length,
                      locales: intl.formatList(pending.preview.affectedLocales, { type: 'unit' }),
                    }
                  )}
                </Typography>
              ) : null}

              {pending?.preview.fieldsKeptAsIs.length ? (
                <Typography variant="pi" textColor="neutral600">
                  {formatMessage(
                    {
                      id: getTranslation('restore.keptAsIs'),
                      defaultMessage: 'Added since this version and left untouched: {fields}.',
                    },
                    { fields: intl.formatList(pending.preview.fieldsKeptAsIs, { type: 'unit' }) }
                  )}
                </Typography>
              ) : null}

              {pending?.preview.fieldsDropped.length ? (
                <Typography variant="pi" textColor="neutral600">
                  {formatMessage(
                    {
                      id: getTranslation('restore.dropped'),
                      defaultMessage: 'No longer in the model and skipped: {fields}.',
                    },
                    { fields: intl.formatList(pending.preview.fieldsDropped, { type: 'unit' }) }
                  )}
                </Typography>
              ) : null}

              {pending?.preview.brokenRelations.length || pending?.preview.missingMedia.length ? (
                <Typography variant="pi" textColor="warning600">
                  {missingTargets(pending.preview, intl)}
                </Typography>
              ) : null}
            </Flex>
          </Dialog.Body>
          <Dialog.Footer>
            <Dialog.Cancel>
              <Button variant="tertiary" disabled={restoring}>
                {formatMessage({ id: getTranslation('restore.cancel'), defaultMessage: 'Cancel' })}
              </Button>
            </Dialog.Cancel>
            <Button onClick={confirmRestore} loading={restoring}>
              {formatMessage({ id: getTranslation('restore.confirm'), defaultMessage: 'Restore' })}
            </Button>
          </Dialog.Footer>
        </Dialog.Content>
      </Dialog.Root>
    </Flex>
  );
};

/**
 * The panel itself.
 *
 * Returning null while there is no `documentId` keeps it out of the way on the
 * create screen, where there is nothing to have a history of yet.
 */
export const HistoryPanel = ({
  model,
  documentId,
  document,
}: {
  model: string;
  documentId?: string;
  document?: { updatedAt?: string };
}) => {
  // Strapi calls panels as hooks, so this has to run before the early return.
  const { formatMessage } = useIntl();

  if (!documentId) return null;

  return {
    title: formatMessage({ id: getTranslation('panel.title'), defaultMessage: 'History' }),
    content: <PanelContent model={model} documentId={documentId} updatedAt={document?.updatedAt} />,
  };
};
