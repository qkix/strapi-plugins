export type Data = Record<string, any>;

export interface Attribute {
  type: string;
  component?: string;
  components?: string[];
  repeatable?: boolean;
  default?: unknown;
}

export interface Schema {
  uid?: string;
  attributes: Record<string, Attribute>;
}

export type Components = Record<string, Schema>;

export interface SeoFields {
  title?: string;
  description?: string;
  image?: string;
}

export interface Settings {
  site: string;
  siteName: string;
  addresses: Record<string, string>;
  fields: Record<string, SeoFields>;
}
