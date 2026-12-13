import * as React from 'react';

import { useFetchClient } from '@strapi/admin/strapi-admin';
import {
  Button,
  Field,
  Flex,
  Modal,
  SingleSelect,
  SingleSelectOption,
  TextInput,
  Typography,
} from '@strapi/design-system';

import { fieldErrors, messageOf, routes } from '../api';
import type { Redirect } from '../api';

interface Props {
  /** The one to change, or null for a new one. */
  redirect: Redirect | null;
  onClose: () => void;
  onSaved: () => void;
}

export const RedirectDialog = ({ redirect, onClose, onSaved }: Props) => {
  const { post, put } = useFetchClient();
  const [source, setSource] = React.useState(redirect?.source ?? '');
  const [target, setTarget] = React.useState(redirect?.target ?? '');
  const [status, setStatus] = React.useState<number>(redirect?.status ?? 301);
  const [saving, setSaving] = React.useState(false);
  const [problems, setProblems] = React.useState<Record<string, string>>({});

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setProblems({});
    try {
      const body = { source, target, status };
      await (redirect ? put(routes.one(redirect.id), body) : post(routes.list, body));
      onSaved();
    } catch (error) {
      const byField = fieldErrors(error);
      setProblems(
        Object.keys(byField).length
          ? byField
          : { form: messageOf(error, 'Could not save the redirect.') }
      );
      setSaving(false);
    }
  };

  return (
    <Modal.Root open onOpenChange={(open: boolean) => !open && onClose()}>
      <Modal.Content>
        <form onSubmit={save} noValidate>
          <Modal.Header>
            <Modal.Title>{redirect ? 'Edit redirect' : 'Add redirect'}</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            <Flex direction="column" alignItems="stretch" gap={4}>
              <Field.Root name="source" error={problems.source} required>
                <Field.Label>Old address</Field.Label>
                <TextInput
                  autoFocus
                  placeholder="/old-page"
                  value={source}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    setSource(event.target.value)
                  }
                />
                <Field.Error />
              </Field.Root>
              <Field.Root
                name="target"
                error={problems.target}
                hint="A path on your site, or a full address anywhere else"
                required
              >
                <Field.Label>New address</Field.Label>
                <TextInput
                  placeholder="/new-page"
                  value={target}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    setTarget(event.target.value)
                  }
                />
                <Field.Error />
                <Field.Hint />
              </Field.Root>
              <Field.Root name="status">
                <Field.Label>Type</Field.Label>
                <SingleSelect value={status} onChange={(value) => setStatus(Number(value))}>
                  <SingleSelectOption value={301}>
                    Permanent (301) - search engines move to the new address
                  </SingleSelectOption>
                  <SingleSelectOption value={302}>
                    Temporary (302) - search engines keep the old one
                  </SingleSelectOption>
                </SingleSelect>
              </Field.Root>
              {problems.form ? (
                <Typography textColor="danger600" role="alert">
                  {problems.form}
                </Typography>
              ) : null}
            </Flex>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="tertiary" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save
            </Button>
          </Modal.Footer>
        </form>
      </Modal.Content>
    </Modal.Root>
  );
};
