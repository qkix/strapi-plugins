import { PLUGIN_ID } from './pluginId';

export interface Redirect {
  id: number;
  source: string;
  target: string;
  status: 301 | 302;
  enabled: boolean;
  origin: 'manual' | 'automatic' | 'import';
  endsAt: string | null;
}

export interface ImportResult {
  added: number;
  changed: number;
  unchanged: number;
  errors: { line: number; message: string }[];
}

export const routes = {
  list: `/${PLUGIN_ID}/redirects`,
  one: (id: number) => `/${PLUGIN_ID}/redirects/${id}`,
  delete: `/${PLUGIN_ID}/redirects/delete`,
  import: `/${PLUGIN_ID}/import`,
  export: `/${PLUGIN_ID}/export`,
};

const bodyOf = (error: any) => error?.response?.data?.error;

/** What the server said, if it said it for people. */
export const messageOf = (error: any, fallback: string): string =>
  error?.response?.status === 400 ? (bodyOf(error)?.message ?? fallback) : fallback;

/** Messages by the field they are about. */
export const fieldErrors = (error: any): Record<string, string> =>
  Object.fromEntries(
    (bodyOf(error)?.details?.errors ?? []).map(({ path, message }: any) => [
      path.join('.'),
      message,
    ])
  );

export const saveFile = (body: string, filename: string): void => {
  // With the mark Excel knows it is UTF-8.
  const url = URL.createObjectURL(new Blob(['\ufeff', body], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};
