import * as React from 'react';

import { useFetchClient, useNotification, useQueryParams } from '@strapi/admin/strapi-admin';
import { Badge, Box, Button, Checkbox, Flex, Grid, Modal, Typography } from '@strapi/design-system';

import { messageFrom, routes } from '../api';
import type { Job, Preview, PreviewField } from '../api';

const FieldPreview = ({
  field,
  job,
  checked,
  onToggle,
}: {
  field: PreviewField;
  job: Job;
  checked: boolean;
  onToggle: () => void;
}) => (
  <Box
    borderColor="neutral200"
    hasRadius
    padding={4}
    width="100%"
    background={checked ? 'neutral0' : 'neutral100'}
  >
    <Flex justifyContent="space-between" gap={2} paddingBottom={3}>
      <Checkbox checked={checked} onCheckedChange={onToggle}>
        {field.name}
      </Checkbox>
      {field.replaces ? (
        <Badge backgroundColor="warning100" textColor="warning700">
          Replaces existing text
        </Badge>
      ) : null}
    </Flex>
    <Flex direction="column" alignItems="stretch" gap={3}>
      {field.segments.map(({ id, source, translation }) => (
        <Grid.Root key={id} gap={{ initial: 1, medium: 4 }}>
          <Grid.Item col={6} xs={12} alignItems="flex-start" direction="column">
            <Typography
              lang={job.sourceLocale}
              textColor="neutral600"
              style={{ overflowWrap: 'anywhere' }}
            >
              {source}
            </Typography>
          </Grid.Item>
          <Grid.Item col={6} xs={12} alignItems="flex-start" direction="column">
            <Typography
              lang={job.targetLocale}
              textColor="neutral800"
              style={{ overflowWrap: 'anywhere' }}
            >
              {translation}
            </Typography>
          </Grid.Item>
        </Grid.Root>
      ))}
    </Flex>
  </Box>
);

/**
 * What would be written, field by field.
 *
 * Fields that already hold a translation start unticked. Somebody may have
 * spent an hour on that text, and replacing it should be a decision rather than
 * what happens when you press the obvious button.
 */
export const PreviewDialog = ({
  job,
  preview,
  targetName,
  onClose,
  onSaved,
}: {
  job: Job;
  preview: Preview;
  targetName: string;
  onClose: () => void;
  onSaved: () => void;
}) => {
  const { post } = useFetchClient();
  const { toggleNotification } = useNotification();
  const [{ query }, setQuery] = useQueryParams<{ plugins?: Record<string, any> }>();
  const [picked, setPicked] = React.useState(
    () => new Set(preview.fields.filter(({ replaces }) => !replaces).map(({ name }) => name))
  );
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const toggle = (name: string) =>
    setPicked((names) => {
      const next = new Set(names);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await post(routes.apply, {
        ...job,
        hash: preview.hash,
        fields: [...picked],
        translations: Object.fromEntries(
          preview.fields
            .filter(({ name }) => picked.has(name))
            .flatMap(({ segments }) => segments.map(({ id, markup }) => [id, markup]))
        ),
      });
      toggleNotification({
        type: 'success',
        message: preview.goesLive
          ? `${targetName} translation saved`
          : `${targetName} translation saved as a draft`,
      });
      onSaved();
      onClose();
      setQuery({
        plugins: { ...query.plugins, i18n: { ...query.plugins?.i18n, locale: job.targetLocale } },
      });
    } catch (cause) {
      setError(messageFrom(cause, 'The translation could not be saved. Nothing was changed.'));
      setSaving(false);
    }
  };

  return (
    <Modal.Root open onOpenChange={(open: boolean) => !open && !saving && onClose()}>
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>Translation to {targetName}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Flex direction="column" alignItems="stretch" gap={4}>
            {preview.fields.length === 0 ? (
              <Typography>There is no text to translate in the saved draft.</Typography>
            ) : null}
            {preview.goesLive ? (
              <Typography textColor="warning700">
                This content type has no drafts, so saving makes the translation public.
              </Typography>
            ) : null}
            {preview.droppedRelations.length > 0 ? (
              <Typography textColor="warning700">
                Some linked entries cannot be carried over to {targetName} and will be left out:{' '}
                {preview.droppedRelations.join(', ')}.
              </Typography>
            ) : null}
            {preview.fields.map((field) => (
              <FieldPreview
                key={field.name}
                field={field}
                job={job}
                checked={picked.has(field.name)}
                onToggle={() => toggle(field.name)}
              />
            ))}
          </Flex>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="tertiary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Flex gap={4}>
            {error ? (
              <Typography textColor="danger600" role="alert">
                {error}
              </Typography>
            ) : null}
            <Button onClick={save} loading={saving} disabled={picked.size === 0}>
              {preview.goesLive ? 'Save' : 'Save as draft'}
            </Button>
          </Flex>
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  );
};
