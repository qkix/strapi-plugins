import type { Actor } from './actor';

export interface ActivityConfig {
  enabled: boolean;
  retentionDays: number | false;
  ignore: string[];
}

export interface NewEvent {
  action: string;
  contentType?: string | null;
  relatedDocumentId?: string | null;
  locale?: string | null;
  /** What it happened to, by name. */
  label?: string | null;
  details?: Record<string, unknown> | null;
  versionId?: number | null;
  actor: Actor;
}
