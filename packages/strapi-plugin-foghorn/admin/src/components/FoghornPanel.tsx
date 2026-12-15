import * as React from 'react';

import { useForm, useQueryParams } from '@strapi/admin/strapi-admin';
import { Button, Flex, Typography } from '@strapi/design-system';
import { CheckCircle, Eye } from '@strapi/icons';
import {
  unstable_useContentManagerContext as useContentManagerContext,
  useDocumentRBAC,
} from '@strapi/strapi/admin';

import { check } from '../analysis/checks';
import type { Finding } from '../analysis/checks';
import { readContent } from '../analysis/content';
import { textOf, valueAt } from '../analysis/paths';
import { change, findSeo, onlyReadable } from '../analysis/seo';
import type { Components, Data, Schema, Settings } from '../analysis/types';
import { measureTitle } from '../measure';
import { useSettings } from '../useSettings';
import { FindingItem } from './FindingItem';
import { PreviewModal } from './PreviewModal';

interface Entry {
  uid: string;
  schema: Schema;
  components: Components;
  /** The field the entry is named after in Strapi. */
  mainField: string;
  isNew: boolean;
}

/** Whether the role may see or change a field, asked the way the form itself asks. */
const usePermissions = ({ schema, components, isNew }: Entry) => {
  const { canUserAction, canReadFields, canCreateFields, canUpdateFields } = useDocumentRBAC(
    'FoghornPanel',
    (rbac) => rbac
  );

  return React.useMemo(() => {
    const may = (fields: string[]) => (path: string) => {
      const [top, next] = path.split('.');
      const attribute = schema.attributes[top];
      // A dynamic zone is allowed or not as a whole.
      if (!next || attribute?.type === 'dynamiczone') {
        return canUserAction(top, fields, (attribute?.type ?? 'string') as never);
      }
      const leaf = components[attribute?.component ?? '']?.attributes[next];
      return canUserAction(path, fields, (leaf?.type ?? 'string') as never);
    };
    return {
      canRead: may(isNew ? canCreateFields : canReadFields),
      canEdit: may(isNew ? canCreateFields : canUpdateFields),
    };
  }, [schema, components, isNew, canUserAction, canReadFields, canCreateFields, canUpdateFields]);
};

const PanelContent = ({ entry, settings }: { entry: Entry; settings: Settings }) => {
  const { uid, schema, components, mainField } = entry;
  const [isOpen, setIsOpen] = React.useState(false);
  const [{ query }] = useQueryParams<{ plugins?: { i18n?: { locale?: string } } }>();
  const values = useForm('FoghornPanel', (form) => form.values) as Data;
  const onChange = useForm('FoghornPanel', (form) => form.onChange);
  const isDisabled = useForm('FoghornPanel', (form) => form.disabled);
  const { canRead, canEdit } = usePermissions(entry);

  // Long texts take a moment to read, and typing must not wait for that.
  const settled = React.useDeferredValue(values);
  const content = React.useMemo(
    () => readContent(settled, schema, components),
    [settled, schema, components]
  );

  const found = findSeo(values, schema, components, settings.fields[uid]);
  if (!found) return null;
  const seo = onlyReadable(found, canRead);
  const mainTitle = textOf(valueAt(values, mainField));
  const findings = check({ seo, content, mainTitle, measure: measureTitle });

  const apply = ({ slot, value }: NonNullable<Finding['fix']>) =>
    onChange(...change(seo, slot, value));

  return (
    <Flex direction="column" alignItems="stretch" gap={4} width="100%">
      {findings.length ? (
        <Flex tag="ul" direction="column" alignItems="stretch" gap={3}>
          {findings.map((finding) => (
            <FindingItem
              key={finding.id}
              finding={finding}
              onFix={
                finding.fix && !isDisabled && canEdit(finding.fix.slot.path)
                  ? () => apply(finding.fix!)
                  : undefined
              }
            />
          ))}
        </Flex>
      ) : (
        <Flex gap={2}>
          <CheckCircle fill="success600" aria-hidden />
          <Typography variant="pi">Nothing to improve here.</Typography>
        </Flex>
      )}
      <Button variant="tertiary" fullWidth startIcon={<Eye />} onClick={() => setIsOpen(true)}>
        Search and social
      </Button>
      {isOpen && (
        <PreviewModal
          seo={seo}
          values={values}
          mainTitle={mainTitle}
          opening={content.paragraphs}
          settings={settings}
          pattern={settings.addresses[uid]}
          locale={query.plugins?.i18n?.locale}
          onClose={() => setIsOpen(false)}
        />
      )}
    </Flex>
  );
};

/**
 * The panel in the edit view.
 *
 * Strapi calls this as a component, which is why it may use hooks and still
 * answer null: a content type without SEO fields has no panel.
 */
export const FoghornPanel = () => {
  const settings = useSettings();
  const { model, contentType, components, layout, id, isSingleType } = useContentManagerContext();
  const schema = contentType as unknown as Schema | undefined;
  const hasSeo = useForm('FoghornPanel', ({ values }) =>
    Boolean(
      schema &&
      settings &&
      findSeo(values, schema, components as unknown as Components, settings.fields[model])
    )
  );

  if (!schema || !settings || !hasSeo) return null;
  return {
    title: 'SEO',
    content: (
      <PanelContent
        settings={settings}
        entry={{
          uid: model,
          schema,
          components: components as unknown as Components,
          mainField: layout.edit.settings.mainField ?? '',
          isNew: !id && !isSingleType,
        }}
      />
    ),
  };
};
