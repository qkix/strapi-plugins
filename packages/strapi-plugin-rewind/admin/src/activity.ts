import { PLUGIN_ID } from './pluginId';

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

const ACTION_LABEL: Record<string, string> = {
  'entry.create': 'Created',
  'entry.update': 'Edited',
  'entry.clone': 'Duplicated',
  'entry.publish': 'Published',
  'entry.unpublish': 'Unpublished',
  'entry.discardDraft': 'Draft discarded',
  'entry.restore': 'Restored',
  'entry.delete': 'Deleted',
  'auth.login': 'Signed in',
  'auth.logout': 'Signed out',
  'auth.failure': 'Failed sign-in',
  'user.create': 'Administrator added',
  'user.update': 'Administrator changed',
  'user.delete': 'Administrator deleted',
  'role.create': 'Role created',
  'role.update': 'Role changed',
  'role.delete': 'Role deleted',
  'role.permissions': 'Permissions changed',
  'api-token.create': 'API token created',
  'api-token.update': 'API token changed',
  'api-token.delete': 'API token deleted',
  'media.create': 'File uploaded',
  'media.update': 'File changed',
  'media.delete': 'File deleted',
};

export const actionLabel = (action: string): string => ACTION_LABEL[action] ?? action;

/** The ones somebody scanning the page is looking for. */
export const isAlarming = (action: string): boolean => /\.(?:delete|failure)$/.test(action);

const UNNAMED_ACTOR: Record<ActivityActor['type'], string> = {
  admin: 'Administrator',
  'api-token': 'API token',
  user: 'Site user',
  public: 'Not signed in',
  server: 'Server',
};

export const actorLabel = ({ type, id, name }: ActivityActor): string => {
  if (!name) return id ? `${UNNAMED_ACTOR[type]} ${id}` : UNNAMED_ACTOR[type];
  if (type === 'api-token') return `${name} (API token)`;
  if (type === 'user') return `${name} (site user)`;
  return name;
};

export const actorKey = ({ type, id }: ActivityActor): string => `${type}:${id ?? ''}`;

const DETAIL_LABEL: Record<string, string> = {
  changed: 'Changed',
  roles: 'Roles',
  rolesAdded: 'Roles added',
  rolesRemoved: 'Roles removed',
  added: 'Added',
  removed: 'Removed',
  adjusted: 'Adjusted',
  locales: 'Locales',
};

/** "read api::article.article" is precise; "read article" is what it means. */
const readable = (value: string): string => value.replace(/api::[\w-]+\./g, '');

export const describeDetails = (
  details: ActivityRow['details']
): Array<{ label: string; values: string[] }> =>
  Object.entries(details ?? {})
    .filter(([, values]) => Array.isArray(values) && values.length > 0)
    .map(([key, values]) => ({ label: DETAIL_LABEL[key] ?? key, values: values.map(readable) }));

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
