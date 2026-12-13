import { PLUGIN_ID } from './pluginId';

export type Address = { state: 'ready'; url: string } | { state: 'none' | 'setup' | 'failed' };

export type FrameCheck =
  | { result: 'ok' }
  | { result: 'unreachable' }
  | { result: 'status'; status: number }
  | { result: 'blocked'; header: string; value: string };

export interface EntryQuery {
  documentId: string;
  locale?: string;
  status: 'draft' | 'published';
}

export const routes = {
  address: (uid: string) => `/${PLUGIN_ID}/address/${uid}`,
  check: (uid: string) => `/${PLUGIN_ID}/check/${uid}`,
};

export const DOCS =
  'https://github.com/qkix/strapi-plugins/tree/main/packages/strapi-plugin-sidecar#set-it-up';
