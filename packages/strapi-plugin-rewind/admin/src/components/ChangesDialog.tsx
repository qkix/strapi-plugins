import * as React from 'react';

import {
  Box,
  Button,
  Flex,
  Loader,
  Modal,
  SingleSelect,
  SingleSelectOption,
  Typography,
} from '@strapi/design-system';
import { useIntl, type IntlShape } from 'react-intl';

import {
  getDiffRenderer,
  type DiffSpan,
  type FieldChange,
  type RelationRef,
} from '../diffRegistry';
import { getTranslation } from '../utils/getTranslation';

export interface VersionDiff {
  from: { id: number; label: string | null; origin: string } | null;
  to: { id: number; label: string | null; origin: string };
  changes: FieldChange[];
  identical: boolean;
}

/** Added and removed words shown inline, the way prose edits are read. */
const Spans = ({ spans }: { spans: DiffSpan[] }) => (
  <Typography variant="omega" tag="p">
    {spans.map((span, index) => {
      if (span.op === 'equal') {
        return (
          <Typography key={index} variant="omega" textColor="neutral600">
            {span.value}
          </Typography>
        );
      }

      return (
        <Typography
          key={index}
          variant="omega"
          textColor={span.op === 'added' ? 'success600' : 'danger600'}
          style={span.op === 'removed' ? { textDecoration: 'line-through' } : { fontWeight: 600 }}
        >
          {span.value}
        </Typography>
      );
    })}
  </Typography>
);

/**
 * What was linked or unlinked, named where the version knows the name.
 *
 * A relation reads as "the author changed to Jane Doe", not as "one relation
 * changed", and the point of storing the name at snapshot time is that it
 * survives the target being deleted. Versions taken before Rewind recorded
 * names have none, so this falls back to counting rather than listing ids -
 * a row of documentIds tells a reader less than the number does.
 */
const describeRefs = (refs: RelationRef[], intl: IntlShape): string => {
  const named = refs.map((ref) => ref.label).filter(Boolean) as string[];
  if (named.length === 0) {
    return intl.formatMessage(
      {
        id: getTranslation('changes.items'),
        defaultMessage: '{count, plural, one {# item} other {# items}}',
      },
      { count: refs.length }
    );
  }

  const unnamed = refs.length - named.length;
  if (!unnamed) return intl.formatList(named, { type: 'unit' });
  return intl.formatList(
    [
      ...named,
      intl.formatMessage(
        { id: getTranslation('list.more'), defaultMessage: '{count} more' },
        { count: unnamed }
      ),
    ],
    { type: 'conjunction' }
  );
};

const asText = (value: unknown, intl: IntlShape): string => {
  if (value === null || value === undefined || value === '') {
    return intl.formatMessage({ id: getTranslation('changes.empty'), defaultMessage: '(empty)' });
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

const Change = ({ change }: { change: FieldChange }) => {
  const intl = useIntl();
  // A package that owns this field type can render it far better than a word
  // diff can - see diffRegistry. The custom field uid wins over the storage
  // type, because every custom field stores itself as `json` and a renderer
  // registered for `json` would claim all of them.
  const Custom =
    (change.customField ? getDiffRenderer(change.customField) : undefined) ??
    getDiffRenderer(change.type);
  if (Custom) return <Custom change={change} />;

  if (change.spans) return <Spans spans={change.spans} />;

  if (change.linked || change.unlinked) {
    return (
      <Flex direction="column" alignItems="flex-start" gap={1}>
        {change.linked?.length ? (
          <Typography variant="pi" textColor="success600">
            + {describeRefs(change.linked, intl)}
          </Typography>
        ) : null}
        {change.unlinked?.length ? (
          <Typography variant="pi" textColor="danger600">
            − {describeRefs(change.unlinked, intl)}
          </Typography>
        ) : null}
      </Flex>
    );
  }

  if (change.before !== undefined || change.after !== undefined) {
    return (
      <Flex gap={2} alignItems="center" wrap="wrap">
        <Typography
          variant="omega"
          textColor="danger600"
          style={{ textDecoration: 'line-through' }}
        >
          {asText(change.before, intl)}
        </Typography>
        <Typography variant="omega" textColor="neutral500">
          →
        </Typography>
        <Typography variant="omega" textColor="success600">
          {asText(change.after, intl)}
        </Typography>
      </Flex>
    );
  }

  // The stored value moved but the readable text did not: a mark was applied,
  // a block was reordered, something changed that this diff cannot describe.
  return (
    <Typography variant="pi" textColor="neutral600">
      {intl.formatMessage({
        id: getTranslation('changes.formatting'),
        defaultMessage: 'Formatting or structure changed; the text is the same.',
      })}
    </Typography>
  );
};

/** The select's value for "compare with whatever came immediately before". */
const PREVIOUS = 'previous';

/**
 * The comparison target lives here rather than in the panel.
 *
 * Picking two versions needs somewhere to put the second choice, and the panel
 * is a narrow column whose rows already carry a badge, a title, a timestamp, a
 * pin and a Restore button. Putting the choice beside the result also means the
 * common case - compare with the one before - stays a single click, and the
 * other question only costs a dropdown once you are already looking at a diff.
 */
export const ChangesDialog = ({
  diff,
  loading,
  onClose,
  subject,
  options,
  againstId,
  onChangeAgainst,
  hasUnloadedVersions,
  failure,
}: {
  diff: VersionDiff | null;
  loading: boolean;
  onClose: () => void;
  /** How the version this was opened from reads, e.g. "Edited · 2 min ago". */
  subject: string;
  /**
   * Every other loaded version of the same document, already described. Left
   * out where there is no list to choose from, which leaves out the choice.
   */
  options?: Array<{ id: number; name: string }>;
  /** null means the version saved immediately before the subject. */
  againstId?: number | null;
  onChangeAgainst?: (againstId: number | null) => void;
  /** Whether the panel is still holding older versions back behind its pager. */
  hasUnloadedVersions?: boolean;
  /** Said when there is no comparison to show. */
  failure?: string;
}) => {
  const { formatMessage } = useIntl();
  const bold = (chunks: React.ReactNode[]) => <b>{chunks}</b>;

  return (
    <Modal.Root open onOpenChange={onClose}>
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>
            {formatMessage({ id: getTranslation('changes.title'), defaultMessage: 'What changed' })}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Flex direction="column" alignItems="stretch" gap={2} paddingBottom={4}>
            <Typography variant="pi" textColor="neutral600">
              {options
                ? formatMessage(
                    {
                      id: getTranslation('changes.comparingWith'),
                      defaultMessage: 'Comparing <b>{subject}</b> with',
                    },
                    { subject, b: bold }
                  )
                : formatMessage(
                    {
                      id: getTranslation('changes.comparingPrevious'),
                      defaultMessage:
                        'Comparing <b>{subject}</b> with the version saved just before it',
                    },
                    { subject, b: bold }
                  )}
            </Typography>
            {/*
            Every value here is a string, including the ids.

            Mixing the "previous" sentinel with numeric ids leaves the select
            unable to match its own value back to an option: picking a version
            and then returning to the default renders the trigger blank, with
            the right diff underneath it.
          */}
            {options ? (
              <SingleSelect
                aria-label={formatMessage({
                  id: getTranslation('changes.compareWith'),
                  defaultMessage: 'Compare with',
                })}
                size="S"
                value={againstId ? String(againstId) : PREVIOUS}
                onChange={(value) =>
                  onChangeAgainst?.(String(value) === PREVIOUS ? null : Number(value))
                }
              >
                <SingleSelectOption value={PREVIOUS}>
                  {formatMessage({
                    id: getTranslation('changes.previous'),
                    defaultMessage: 'The version saved just before it',
                  })}
                </SingleSelectOption>
                {options.map((option) => (
                  <SingleSelectOption key={option.id} value={String(option.id)}>
                    {option.name}
                  </SingleSelectOption>
                ))}
              </SingleSelect>
            ) : null}
            {hasUnloadedVersions ? (
              <Typography variant="pi" textColor="neutral600">
                {formatMessage(
                  {
                    id: getTranslation('changes.unloaded'),
                    defaultMessage:
                      'Only versions loaded in the panel are listed. Use <b>Show older versions</b> there to reach further back.',
                  },
                  { b: bold }
                )}
              </Typography>
            ) : null}
          </Flex>

          {loading ? (
            <Flex justifyContent="center" padding={4}>
              <Loader small>
                {formatMessage({
                  id: getTranslation('changes.loading'),
                  defaultMessage: 'Comparing',
                })}
              </Loader>
            </Flex>
          ) : !diff ? (
            <Typography textColor="danger600">
              {failure ??
                formatMessage({
                  id: getTranslation('changes.failure'),
                  defaultMessage: 'Could not compare these versions.',
                })}
            </Typography>
          ) : (
            <Flex direction="column" alignItems="stretch" gap={4}>
              {!diff.from ? (
                <Typography variant="pi" textColor="neutral600">
                  {formatMessage({
                    id: getTranslation('changes.earliest'),
                    defaultMessage:
                      'This is the earliest version of the document, so everything in it is new.',
                  })}
                </Typography>
              ) : null}

              {diff.identical ? (
                <Typography textColor="neutral600">
                  {formatMessage({
                    id: getTranslation('changes.identical'),
                    defaultMessage: 'Nothing changed between these two versions.',
                  })}
                </Typography>
              ) : (
                diff.changes.map((change) => (
                  <Box key={change.field}>
                    <Typography variant="sigma" textColor="neutral600">
                      {change.field}
                    </Typography>
                    <Box paddingTop={1}>
                      <Change change={change} />
                    </Box>
                  </Box>
                ))
              )}
            </Flex>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="tertiary" onClick={onClose}>
            {formatMessage({ id: getTranslation('changes.close'), defaultMessage: 'Close' })}
          </Button>
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  );
};
