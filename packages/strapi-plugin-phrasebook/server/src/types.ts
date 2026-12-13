export type ProviderName = 'deepl' | 'anthropic' | 'openai';

export interface PhrasebookConfig {
  provider?: ProviderName;
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  glossary: string[];
  instructions?: string;
  skipFields: string[];
  localeNames: Record<string, string>;
}

export interface TranslationRequest {
  /** Segments in the markup described in `text/markup.ts`. */
  segments: string[];
  sourceLocale: string;
  targetLocale: string;
}

/** Returns one translation per segment, in the same order. */
export type Provider = (request: TranslationRequest) => Promise<string[]>;

export interface Segment {
  id: number;
  /** The top-level field it belongs to, which is what an editor can pick. */
  field: string;
  markup: string;
}
