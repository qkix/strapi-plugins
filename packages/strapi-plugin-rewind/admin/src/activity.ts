import type { IntlShape, MessageDescriptor } from 'react-intl';

import { PLUGIN_ID } from './pluginId';
import { getTranslation } from './utils/getTranslation';

type FormatMessage = IntlShape['formatMessage'];

export interface ActivityActor {
  type: 'admin' | 'api-token' | 'user' | 'public' | 'server';
  id: number | null;
  name: string | null;
}

export interface ActivityContentType {
  uid: string;
  name: string;
  /** Null once the type is gone from the project. */
  kind: 'collectionType' | 'singleType' | null;
}

export interface ActivityRow {
  id: number;
  createdAt: string;
  action: string;
  contentType: ActivityContentType | null;
  documentId: string | null;
  /** Whether the entry is still there to be opened. */
  exists: boolean;
  locale: string | null;
  label: string | null;
  actor: ActivityActor;
  source: 'admin' | 'mcp' | 'api' | 'server';
  details: Record<string, string[]> | null;
  versionId: number | null;
}

export interface ActivityOptions {
  actions: string[];
  contentTypes: ActivityContentType[];
  actors: ActivityActor[];
}

export const routes = {
  list: `/${PLUGIN_ID}/activity`,
  options: `/${PLUGIN_ID}/activity/options`,
  export: `/${PLUGIN_ID}/activity/export`,
};

const ACTION_LABEL: Record<string, MessageDescriptor> = {
  'entry.create': { id: getTranslation('activity.action.entry.create'), defaultMessage: 'Created' },
  'entry.update': { id: getTranslation('activity.action.entry.update'), defaultMessage: 'Edited' },
  'entry.clone': {
    id: getTranslation('activity.action.entry.clone'),
    defaultMessage: 'Duplicated',
  },
  'entry.publish': {
    id: getTranslation('activity.action.entry.publish'),
    defaultMessage: 'Published',
  },
  'entry.unpublish': {
    id: getTranslation('activity.action.entry.unpublish'),
    defaultMessage: 'Unpublished',
  },
  'entry.discardDraft': {
    id: getTranslation('activity.action.entry.discardDraft'),
    defaultMessage: 'Draft discarded',
  },
  'entry.restore': {
    id: getTranslation('activity.action.entry.restore'),
    defaultMessage: 'Restored',
  },
  'entry.delete': { id: getTranslation('activity.action.entry.delete'), defaultMessage: 'Deleted' },
  'auth.login': { id: getTranslation('activity.action.auth.login'), defaultMessage: 'Signed in' },
  'auth.logout': {
    id: getTranslation('activity.action.auth.logout'),
    defaultMessage: 'Signed out',
  },
  'auth.failure': {
    id: getTranslation('activity.action.auth.failure'),
    defaultMessage: 'Failed sign-in',
  },
  'user.create': {
    id: getTranslation('activity.action.user.create'),
    defaultMessage: 'Administrator added',
  },
  'user.update': {
    id: getTranslation('activity.action.user.update'),
    defaultMessage: 'Administrator changed',
  },
  'user.delete': {
    id: getTranslation('activity.action.user.delete'),
    defaultMessage: 'Administrator deleted',
  },
  'role.create': {
    id: getTranslation('activity.action.role.create'),
    defaultMessage: 'Role created',
  },
  'role.update': {
    id: getTranslation('activity.action.role.update'),
    defaultMessage: 'Role changed',
  },
  'role.delete': {
    id: getTranslation('activity.action.role.delete'),
    defaultMessage: 'Role deleted',
  },
  'role.permissions': {
    id: getTranslation('activity.action.role.permissions'),
    defaultMessage: 'Permissions changed',
  },
  'api-token.create': {
    id: getTranslation('activity.action.api-token.create'),
    defaultMessage: 'API token created',
  },
  'api-token.update': {
    id: getTranslation('activity.action.api-token.update'),
    defaultMessage: 'API token changed',
  },
  'api-token.delete': {
    id: getTranslation('activity.action.api-token.delete'),
    defaultMessage: 'API token deleted',
  },
  'media.create': {
    id: getTranslation('activity.action.media.create'),
    defaultMessage: 'File uploaded',
  },
  'media.update': {
    id: getTranslation('activity.action.media.update'),
    defaultMessage: 'File changed',
  },
  'media.delete': {
    id: getTranslation('activity.action.media.delete'),
    defaultMessage: 'File deleted',
  },
};

export const actionLabel = (action: string, formatMessage: FormatMessage): string =>
  ACTION_LABEL[action] ? formatMessage(ACTION_LABEL[action]) : action;

/** The ones somebody scanning the page is looking for. */
export const isAlarming = (action: string): boolean => /\.(?:delete|failure)$/.test(action);

const UNNAMED_ACTOR: Record<ActivityActor['type'], MessageDescriptor> = {
  admin: { id: getTranslation('activity.actor.admin'), defaultMessage: 'Administrator' },
  'api-token': { id: getTranslation('activity.actor.api-token'), defaultMessage: 'API token' },
  user: { id: getTranslation('activity.actor.user'), defaultMessage: 'Site user' },
  public: { id: getTranslation('activity.actor.public'), defaultMessage: 'Not signed in' },
  server: { id: getTranslation('activity.actor.server'), defaultMessage: 'Server' },
};

export const actorLabel = (
  { type, id, name }: ActivityActor,
  formatMessage: FormatMessage
): string => {
  if (!name) {
    const kind = formatMessage(UNNAMED_ACTOR[type]);
    return id
      ? formatMessage(
          { id: getTranslation('activity.actor.unnamed'), defaultMessage: '{kind} {id}' },
          { kind, id }
        )
      : kind;
  }
  if (type === 'api-token') {
    return formatMessage(
      { id: getTranslation('activity.actor.apiTokenNamed'), defaultMessage: '{name} (API token)' },
      { name }
    );
  }
  if (type === 'user') {
    return formatMessage(
      { id: getTranslation('activity.actor.userNamed'), defaultMessage: '{name} (site user)' },
      { name }
    );
  }
  return name;
};

export const actorKey = ({ type, id }: ActivityActor): string => `${type}:${id ?? ''}`;

const DETAIL_LABEL: Record<string, MessageDescriptor> = {
  changed: { id: getTranslation('activity.detail.changed'), defaultMessage: 'Changed' },
  roles: { id: getTranslation('activity.detail.roles'), defaultMessage: 'Roles' },
  rolesAdded: { id: getTranslation('activity.detail.rolesAdded'), defaultMessage: 'Roles added' },
  rolesRemoved: {
    id: getTranslation('activity.detail.rolesRemoved'),
    defaultMessage: 'Roles removed',
  },
  added: { id: getTranslation('activity.detail.added'), defaultMessage: 'Added' },
  removed: { id: getTranslation('activity.detail.removed'), defaultMessage: 'Removed' },
  adjusted: { id: getTranslation('activity.detail.adjusted'), defaultMessage: 'Adjusted' },
  locales: { id: getTranslation('activity.detail.locales'), defaultMessage: 'Locales' },
};

/** "read api::article.article" is precise; "read article" is what it means. */
const readable = (value: string): string => value.replace(/api::[\w-]+\./g, '');

export const describeDetails = (
  details: ActivityRow['details'],
  formatMessage: FormatMessage
): Array<{ label: string; values: string[] }> =>
  Object.entries(details ?? {})
    .filter(([, values]) => Array.isArray(values) && values.length > 0)
    .map(([key, values]) => ({
      label: DETAIL_LABEL[key] ? formatMessage(DETAIL_LABEL[key]) : key,
      values: values.map(readable),
    }));

/** Where the entry is edited, or null when there is nothing left to open. */
export const entryPath = ({
  contentType,
  documentId,
  exists,
  locale,
}: ActivityRow): string | null => {
  if (!contentType?.kind || !exists) return null;
  const search = locale ? `?plugins[i18n][locale]=${encodeURIComponent(locale)}` : '';
  return contentType.kind === 'singleType'
    ? `/content-manager/single-types/${contentType.uid}${search}`
    : `/content-manager/collection-types/${contentType.uid}/${documentId}${search}`;
};

/**
 * A day as its first moment where the reader is, so that "until 5 May" takes in
 * all of 5 May on their clock and not on the server's.
 */
export const startOfDay = (day: string, plusDays = 0): string => {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date + plusDays).toISOString();
};

/**
 * To and from Strapi's date picker, which answers with midnight where the reader
 * is but takes its value as midnight UTC. Giving it back its own answer moves
 * the date a day back, every time, anywhere east of Greenwich.
 */
export const fromPicker = (date: Date): string =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');

export const toPicker = (day: string): Date => new Date(day);

export const saveCsv = (body: string, filename: string): void => {
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};
