/** Sorts a copy. Equal rows fall back to their id, in the same order both ways, so pages never overlap. */
export function sortRows<T>(rows: readonly T[], compare: (a: T, b: T) => number, id: (row: T) => string, direction: 'asc' | 'desc'): T[] {
  const sign = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => sign * compare(a, b) || id(a).localeCompare(id(b)));
}

/**
 * Every matching row, for export: walks the same query the screen uses, page by
 * page, so filters, sort and the signed-in user's access are applied by the server.
 */
export async function fetchAllRows<T>(
  fetchPage: (page: number, pageSize: number) => Promise<{ items: T[]; totalPages: number }>,
  pageSize = 100,
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1, totalPages = 1; page <= totalPages; page += 1) {
    const result = await fetchPage(page, pageSize);
    rows.push(...result.items);
    totalPages = result.totalPages;
  }
  return rows;
}

export interface ExportColumn<T> {
  header: string;
  value: (row: T) => string | number | null | undefined;
  /** Phone numbers and codes: a spreadsheet must not turn them into numbers. */
  text?: boolean;
}

function cell(value: string | number | null | undefined, asText = false): string {
  let text = String(value ?? '');
  // ="..." is how a CSV tells Excel to keep text; doubled quotes keep it inert. Excel caps the literal at 255.
  if (asText && text && text.length <= 255) text = `="${text.replace(/"/g, '""')}"`;
  // A spreadsheet would run text starting like a formula; signed numbers stay numbers.
  else if (/^[=+\-@\t\r]/.test(text) && (asText || !/^[+-]?\d+(\.\d+)?$/.test(text))) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV with the currency and period written above the columns. The BOM keeps Arabic readable in Excel. */
export function toCsv<T>(columns: ExportColumn<T>[], rows: T[], meta: { currency?: string; period?: string } = {}): string {
  const heading = [
    ...(meta.currency ? [['Currency', meta.currency]] : []),
    ...(meta.period ? [['Period', meta.period]] : []),
    columns.map((column) => column.header),
  ].map((line) => line.map((value) => cell(value)).join(','));
  const body = rows.map((row) => columns.map((column) => cell(column.value(row), column.text)).join(','));
  return `\uFEFF${[...heading, ...body].join('\r\n')}\r\n`;
}

export function downloadCsv(filename: string, csv: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
