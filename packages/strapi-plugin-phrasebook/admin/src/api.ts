import { PLUGIN_ID } from './pluginId';

export interface LocaleStatus {
  code: string;
  name: string;
  exists: boolean;
  writable: boolean;
}

export interface Status {
  localized: boolean;
  problem: string | null;
  locales: LocaleStatus[];
}

export interface PreviewSegment {
  id: number;
  source: string;
  translation: string;
  markup: string;
}

export interface PreviewField {
  name: string;
  /** The target already has something in this field. */
  replaces: boolean;
  segments: PreviewSegment[];
}

export interface Preview {
  hash: string;
  targetExists: boolean;
  goesLive: boolean;
  droppedRelations: string[];
  fields: PreviewField[];
}

export interface Job {
  uid: string;
  documentId: string;
  sourceLocale: string;
  targetLocale: string;
}

export const routes = {
  status: (uid: string, documentId: string) => `/${PLUGIN_ID}/status/${uid}/${documentId}`,
  preview: `/${PLUGIN_ID}/preview`,
  apply: `/${PLUGIN_ID}/apply`,
};

/** The server's own words when it sent any: they say what to do next. */
export const messageFrom = (error: unknown, fallback: string): string => {
  const { name, message } = (error ?? {}) as { name?: string; message?: string };
  return message && name !== 'InternalServerError' ? message : fallback;
};
