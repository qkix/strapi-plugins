import * as React from 'react';

import { useFetchClient } from '@strapi/admin/strapi-admin';
import { Box, Button, Field, Flex, Loader, Modal, Typography } from '@strapi/design-system';

import { messageOf, routes } from '../api';
import type { ImportResult } from '../api';

const SHOWN_ERRORS = 50;

interface Props {
  onClose: () => void;
  onImported: (result: ImportResult) => void;
}

/** Choose a file, read what it would do, and only then do it. */
export const ImportDialog = ({ onClose, onImported }: Props) => {
  const { post } = useFetchClient();
  const [csv, setCsv] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<ImportResult | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);

  const send = async (text: string, dryRun: boolean): Promise<ImportResult | null> => {
    setBusy(true);
    setProblem(null);
    try {
      const { data } = await post<{ data: ImportResult }>(routes.import, { csv: text, dryRun });
      return data.data;
    } catch (error: any) {
      setProblem(
        error?.response?.status === 413
          ? 'This file is too big for your Strapi. Split it and import the parts.'
          : messageOf(error, 'Could not read the file.')
      );
      return null;
    } finally {
      setBusy(false);
    }
  };

  const choose = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setPreview(null);
    setCsv(null);
    if (!file) return;
    const text = await file.text();
    setCsv(text);
    setPreview(await send(text, true));
  };

  const apply = async () => {
    const result = csv && (await send(csv, false));
    if (result) onImported(result);
  };

  const toSave = preview ? preview.added + preview.changed : 0;

  return (
    <Modal.Root open onOpenChange={(open: boolean) => !open && onClose()}>
      <Modal.Content>
        <Modal.Header>
          <Modal.Title>Import redirects</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <Flex direction="column" alignItems="stretch" gap={4}>
            <Typography>
              A CSV file with the columns source and target, and if you like status (301 or 302) and
              enabled. Nothing is saved until you confirm.
            </Typography>
            <Field.Root name="file">
              <Field.Label>File</Field.Label>
              <input
                id="signpost-file"
                aria-label="CSV file"
                type="file"
                accept=".csv,.tsv,.txt,text/csv"
                disabled={busy}
                onChange={choose}
              />
            </Field.Root>
            {busy ? <Loader small>Reading the file</Loader> : null}
            {problem ? (
              <Typography textColor="danger600" role="alert">
                {problem}
              </Typography>
            ) : null}
            {preview ? (
              <Box aria-live="polite">
                <Typography tag="p" fontWeight="bold">
                  {preview.added} new, {preview.changed} changed, {preview.unchanged} already there
                </Typography>
                {preview.errors.length ? (
                  <Box paddingTop={3}>
                    <Typography tag="p" textColor="danger600">
                      {preview.errors.length === 1
                        ? '1 line has a problem and will be left out:'
                        : `${preview.errors.length} lines have problems and will be left out:`}
                    </Typography>
                    <Box tag="ul" paddingTop={2}>
                      {preview.errors.slice(0, SHOWN_ERRORS).map(({ line, message }) => (
                        <li key={line}>
                          <Typography variant="pi" style={{ overflowWrap: 'anywhere' }}>
                            Line {line}: {message}
                          </Typography>
                        </li>
                      ))}
                    </Box>
                    {preview.errors.length > SHOWN_ERRORS ? (
                      <Typography variant="pi">
                        and {preview.errors.length - SHOWN_ERRORS} more
                      </Typography>
                    ) : null}
                  </Box>
                ) : null}
              </Box>
            ) : null}
          </Flex>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="tertiary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={toSave === 0 || busy} onClick={apply}>
            {toSave ? `Import ${toSave}` : 'Import'}
          </Button>
        </Modal.Footer>
      </Modal.Content>
    </Modal.Root>
  );
};
