/** A path with `{field}` placeholders, or a function for anything cleverer. */
export type Address = string | ((entry: any) => string | null | undefined);

/**
 * - `manual`: typed in the admin panel
 * - `automatic`: an entry moved
 * - `import`: came from a CSV file
 */
export type Origin = 'manual' | 'automatic' | 'import';

export interface RedirectInput {
  source: string;
  target: string;
  status: number;
  enabled: boolean;
}

export interface Redirect extends RedirectInput {
  id: number;
  origin: Origin;
  createdAt: string;
}
