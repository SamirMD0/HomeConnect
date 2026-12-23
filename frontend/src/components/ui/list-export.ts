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
}

function cell(value: string | number | null | undefined): string {
  let text = String(value ?? '');
  // A spreadsheet would run text starting like a formula; signed numbers stay numbers.
  if (/^[=+\-@\t\r]/.test(text) && !/^[+-]?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV with the currency and period written above the columns. The BOM keeps Arabic readable in Excel. */
export function toCsv<T>(columns: ExportColumn<T>[], rows: T[], meta: { currency?: string; period?: string } = {}): string {
  const lines = [
    ...(meta.currency ? [['Currency', meta.currency]] : []),
    ...(meta.period ? [['Period', meta.period]] : []),
    columns.map((column) => column.header),
    ...rows.map((row) => columns.map((column) => column.value(row))),
  ];
  return `\uFEFF${lines.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`;
}

export function downloadCsv(filename: string, csv: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
