import * as React from 'react';

import { useFetchClient, useRBAC } from '@strapi/admin/strapi-admin';
import {
  Button,
  Field,
  Flex,
  SingleSelect,
  SingleSelectOption,
  Typography,
} from '@strapi/design-system';

import { messageFrom, routes } from '../api';
import type { Job, LocaleStatus, Preview, Status } from '../api';
import { PLUGIN_ID } from '../pluginId';
import { PreviewDialog } from './PreviewDialog';

const PERMISSIONS = [{ action: `plugin::${PLUGIN_ID}.translate`, subject: null }];

const PanelContent = ({
  uid,
  documentId,
  source,
  status,
  onSaved,
}: {
  uid: string;
  documentId: string;
  source: LocaleStatus;
  status: Status;
  onSaved: () => void;
}) => {
  const { post } = useFetchClient();
  const targets = status.locales.filter(({ code, writable }) => writable && code !== source.code);
  const [chosen, setChosen] = React.useState<string | null>(null);
  const [working, setWorking] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<{ job: Job; preview: Preview } | null>(null);

  // A language that has nothing yet is the likelier reason to be here.
  const target =
    targets.find(({ code }) => code === chosen) ??
    targets.find(({ exists }) => !exists) ??
    targets[0];

  if (status.problem) {
    return (
      <Typography variant="pi" textColor="neutral600">
        {status.problem} A developer can set it up in the plugin configuration.
      </Typography>
    );
  }
  if (!target) {
    return (
      <Typography variant="pi" textColor="neutral600">
        There is no other language you can write to.
      </Typography>
    );
  }

  const translate = async () => {
    const job = { uid, documentId, sourceLocale: source.code, targetLocale: target.code };
    setWorking(true);
    setError(null);
    try {
      const { data } = await post<{ data: Preview }>(routes.preview, job);
      setResult({ job, preview: data.data });
    } catch (cause) {
      setError(messageFrom(cause, 'The translation failed. Nothing was changed.'));
    } finally {
      setWorking(false);
    }
  };

  return (
    <Flex direction="column" alignItems="stretch" gap={3} width="100%">
      <Field.Root name="phrasebook-target" width="100%">
        <Field.Label>From {source.name} to</Field.Label>
        <SingleSelect
          value={target.code}
          onChange={(code: string | number) => setChosen(String(code))}
          disabled={working}
        >
          {targets.map(({ code, name, exists }) => (
            <SingleSelectOption key={code} value={code}>
              {exists ? name : `${name} - new`}
            </SingleSelectOption>
          ))}
        </SingleSelect>
      </Field.Root>
      <Button variant="secondary" fullWidth loading={working} onClick={translate}>
        Translate
      </Button>
      <Typography variant="pi" textColor={error ? 'danger600' : 'neutral600'} role="status">
        {error ?? 'Uses the last saved draft. You review the result before anything is written.'}
      </Typography>
      {result ? (
        <PreviewDialog
          job={result.job}
          preview={result.preview}
          targetName={target.name}
          onClose={() => setResult(null)}
          onSaved={onSaved}
        />
      ) : null}
    </Flex>
  );
};

/**
 * Hidden wherever it could not work: on an unsaved document, on a content type
 * that is not localized, and for a role without the permission.
 */
export const TranslatePanel = ({
  model,
  documentId,
  document,
}: {
  model: string;
  documentId?: string;
  document?: { locale?: string | null };
}) => {
  const { get } = useFetchClient();
  const { allowedActions } = useRBAC(PERMISSIONS);
  const [status, setStatus] = React.useState<Status | null>(null);
  const [saves, setSaves] = React.useState(0);
  const allowed = Boolean((allowedActions as Record<string, boolean>).canTranslate);

  React.useEffect(() => {
    if (!allowed || !documentId) return undefined;

    let current = true;
    get<{ data: Status }>(routes.status(model, documentId))
      .then(({ data }) => current && setStatus(data.data))
      .catch(() => current && setStatus(null));
    return () => {
      current = false;
    };
  }, [allowed, get, model, documentId, saves]);

  const source = status?.locales.find(({ code }) => code === document?.locale);
  if (!allowed || !documentId || !status?.localized || !source) return null;

  return {
    title: 'Translate',
    content: (
      <PanelContent
        key={`${documentId}-${source.code}`}
        uid={model}
        documentId={documentId}
        source={source}
        status={status}
        onSaved={() => setSaves((count) => count + 1)}
      />
    ),
  };
};
