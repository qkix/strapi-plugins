import { AddressError, readSource, readTarget } from './address';
import type { RedirectInput } from './types';

const COLUMNS: Record<string, string[]> = {
  source: ['source', 'from', 'old', 'old url', 'redirect from'],
  target: ['target', 'to', 'new', 'new url', 'destination', 'redirect to'],
  status: ['status', 'code', 'type', 'status code'],
  enabled: ['enabled', 'active'],
};

/** 308 and 307 are 301 and 302 for requests that send data, which pages do not get. */
const STATUSES: Record<string, number> = {
  '': 301,
  '301': 301,
  '308': 301,
  permanent: 301,
  '302': 302,
  '307': 302,
  temporary: 302,
};
const OFF = ['false', '0', 'no', 'off'];

/** Semicolons are what Excel writes wherever the decimal separator is a comma. */
const delimiterOf = (text: string): string => {
  const [line] = text.split(/\r?\n/, 1);
  const count = (delimiter: string) => line.split(delimiter).length;
  return [',', ';', '\t'].reduce((best, next) => (count(next) > count(best) ? next : best));
};

/** Cells, each row with the line it starts on - a quoted cell may span several. */
const parse = (text: string): { line: number; cells: string[] }[] => {
  const delimiter = delimiterOf(text);
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let startedOn = 1;

  const endRow = () => {
    cells.push(cell.trim());
    if (cells.some(Boolean)) rows.push({ line: startedOn, cells });
    cells = [];
    cell = '';
  };

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '\n') line += 1;

    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (char === delimiter) {
      cells.push(cell.trim());
      cell = '';
    } else if (char === '\n') {
      endRow();
      startedOn = line;
    } else {
      cell += char;
    }
  }
  endRow();
  return rows;
};

export interface LineError {
  line: number;
  message: string;
}

/** The redirects in a file, and what is wrong with the lines that are not. */
export const readCsv = (
  text: string
): { rows: (RedirectInput & { line: number })[]; errors: LineError[] } => {
  const table = parse(text.replace(/^\ufeff/, ''));
  const first = table[0]?.cells.map((cell) => cell.toLowerCase()) ?? [];
  const at = (name: string) => first.findIndex((cell) => COLUMNS[name].includes(cell));

  // Without names, the columns are taken in the order we write them.
  const named = at('source') !== -1 && at('target') !== -1;
  const index = Object.fromEntries(
    Object.keys(COLUMNS).map((name, position) => [name, named ? at(name) : position])
  );

  const rows: (RedirectInput & { line: number })[] = [];
  const errors: LineError[] = [];
  const seen = new Map<string, number>();

  for (const { line, cells } of named ? table.slice(1) : table) {
    try {
      const source = readSource(cells[index.source] ?? '');
      const target = readTarget(cells[index.target] ?? '');
      const status = STATUSES[(cells[index.status] ?? '').toLowerCase()];
      if (!status) throw new AddressError('The type must be 301 or 302.');
      if (seen.has(source)) {
        throw new AddressError(`The same old address is already on line ${seen.get(source)}.`);
      }
      seen.set(source, line);
      const enabled = !OFF.includes((cells[index.enabled] ?? '').toLowerCase());
      rows.push({ line, source, target, status, enabled });
    } catch (error) {
      if (!(error instanceof AddressError)) throw error;
      errors.push({ line, message: error.message });
    }
  }
  return { rows, errors };
};

const cell = (value: unknown): string => {
  const text = String(value);
  return /[",;\s]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Every address starts with / or http, so no cell can pass for a formula. */
export const writeCsv = (rows: RedirectInput[]): string =>
  `${[
    Object.keys(COLUMNS).join(','),
    ...rows.map((row) => [row.source, row.target, row.status, row.enabled].map(cell).join(',')),
  ].join('\r\n')}\r\n`;
