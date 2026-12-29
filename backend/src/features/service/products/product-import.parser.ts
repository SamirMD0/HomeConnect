import { parseCsvRecords } from '../../../lib/csv-import';
export { parseCsvRecords, importFileHash } from '../../../lib/csv-import';
import { ValidationError } from '../../../lib/errors';

export const MAX_PRODUCT_IMPORT_ROWS = 2_000;
export const MAX_PRODUCT_IMPORT_BYTES = 750_000;

export interface ParsedProductImportRow {
  rowNumber: number;
  family: string;
  externalCode: string;
  description: string;
  brand?: string | null;
  productType?: string | null;
  quantity: number;
  costUsd: string | null;
  issues: string[];
  /** Set only by the organized layout (a header row with product_name and sku). */
  layout?: ProductImportLayout;
  /** CSV category, sub-family and family, most specific first. */
  categoryCandidates?: string[];
  specifications?: Array<{ label: string; value: string }>;
  specificationNotes?: string | null;
  reviewStatus?: string | null;
  reviewNotes?: string | null;
  /** The raw quantity text when it was invalid, so the preview can show it. */
  fileQuantity?: string;
  /**
   * M9: the file's quantity was negative (sold in the old system but never
   * entered). The product starts at 0 sellable units and this many units go to
   * a "Missing – to check" entry in the import's branch.
   */
  missingQuantity?: number;
}

export type ProductImportLayout = 'REPORT' | 'ORGANIZED';

export const QUANTITY_ISSUE = 'Quantity must be a whole number between 0 and 100,000';

/** A whole negative quantity down to −100,000 is a shortage, not an error. */
export function negativeShortage(raw: string): number | null {
  const value = Number(raw);
  return raw.trim() !== '' && Number.isInteger(value) && value < 0 && value >= -100_000 ? -value : null;
}

/** Number() that also reads thousands separators: reports write "1,300.00". */
export function parseImportNumber(value: string): number {
  const text = value.trim();
  if (!text) return Number.NaN;
  return Number(/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text) ? text.replace(/,/g, '') : text);
}

export function normalizeExternalCode(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleUpperCase('en-US');
}

export function parseProductInventoryCsv(csvText: string): ParsedProductImportRow[] {
  if (Buffer.byteLength(csvText, 'utf8') > MAX_PRODUCT_IMPORT_BYTES) {
    throw new ValidationError('CSV file cannot exceed 750 KB');
  }
  const records = parseCsvRecords(csvText.replace(/^\uFEFF/, ''));
  const header = organizedHeader(records[0]);
  const rows = header ? parseOrganizedRecords(records.slice(1), header) : records.flatMap((record, index) => {
    const parsed = parseReportRecord(record, index + 1);
    return parsed ? [parsed] : [];
  });
  if (rows.length === 0) throw new ValidationError('No product rows were found in the CSV');
  if (rows.length > MAX_PRODUCT_IMPORT_ROWS) {
    throw new ValidationError(`A product import cannot exceed ${MAX_PRODUCT_IMPORT_ROWS} rows`);
  }
  return rows;
}

/**
 * The price headings of the "Stock Inventory" report. It has no "Total" column:
 * the product values follow the last heading, one per heading.
 */
const REPORT_PRICE_HEADINGS = ['purchase usd', 'lastcost usd', 'averagecost usd', 'selling usd', 'bestprice usd'];
/** What the product really cost, most recent first. A selling price is never a cost. */
const REPORT_COST_HEADINGS = ['lastcost usd', 'purchase usd', 'averagecost usd'];

const reportHeading = (cell: string | undefined) => (cell ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US').replace(/^(last|average|best) /, '$1');

function reportPriceHeadings(record: string[], start: number): string[] {
  const headings: string[] = [];
  for (let index = start; REPORT_PRICE_HEADINGS.includes(reportHeading(record[index])); index += 1) headings.push(reportHeading(record[index]));
  return headings;
}

function parseReportRecord(record: string[], rowNumber: number): ParsedProductImportRow | null {
  const familyLabel = findCell(record, 'Family:');
  const codeLabel = findCell(record, 'Code');
  const descriptionLabel = findCell(record, 'Description');
  const quantityLabel = findCell(record, 'Qty', codeLabel + 1);
  // Some inventory exports hide the cost headings while preserving their two
  // empty cells. Anchor those cells to the product headings, so the footer's
  // TOTAL is never mistaken for the start of the product values.
  const hiddenCostHeaders = codeLabel >= 0
    && descriptionLabel === codeLabel + 1
    && quantityLabel === descriptionLabel + 1
    && record[quantityLabel + 1]?.trim() === ''
    && record[quantityLabel + 2]?.trim() === '';
  const priceHeadings = quantityLabel >= 0 ? reportPriceHeadings(record, quantityLabel + 1) : [];
  const costLabel = priceHeadings.length || hiddenCostHeaders ? quantityLabel + 1 : findCell(record, 'Cost USD');
  const totalLabel = priceHeadings.length ? quantityLabel + priceHeadings.length
    : hiddenCostHeaders ? quantityLabel + 2 : findCell(record, 'Total', costLabel + 1);
  if ([familyLabel, codeLabel, descriptionLabel, quantityLabel, costLabel, totalLabel].some((index) => index < 0)) return null;

  // This accounting report repeats its column labels on every physical row;
  // the product values immediately follow the last cost or price header cell.
  const valueStart = totalLabel + 1;
  const family = record[familyLabel + 1]?.trim() ?? '';
  const externalCode = record[valueStart]?.trim() ?? '';
  const description = record[valueStart + 1]?.trim() ?? '';
  const rawQuantity = record[valueStart + 2]?.trim() ?? '';
  const costs = priceHeadings.length
    ? REPORT_COST_HEADINGS.flatMap((heading) => {
        const position = priceHeadings.indexOf(heading);
        return position < 0 ? [] : [record[valueStart + 3 + position]?.trim() ?? ''];
      })
    : [record[valueStart + 3]?.trim() ?? ''];
  // Zero means "not supplied", so the next cost column is used instead.
  const rawCost = costs.find((cost) => cost && parseImportNumber(cost) !== 0) ?? '';
  const issues: string[] = [];
  const quantityNumber = parseImportNumber(rawQuantity);
  const costNumber = parseImportNumber(rawCost);

  if (!externalCode) issues.push('Product code is required');
  if (externalCode.length > 120) issues.push('Product code cannot exceed 120 characters');
  if (!description) issues.push('Product description is required');
  if (description.length > 200) issues.push('Product description cannot exceed 200 characters');
  if (!family) issues.push('Family is required');
  const shortage = negativeShortage(rawQuantity);
  if (shortage === null && (!Number.isInteger(quantityNumber) || quantityNumber < 0 || quantityNumber > 100_000)) {
    issues.push(QUANTITY_ISSUE);
  }
  if (rawCost && (!Number.isFinite(costNumber) || costNumber < 0)) issues.push('Cost USD must be a non-negative number');

  return {
    rowNumber,
    family,
    externalCode,
    description,
    quantity: Number.isInteger(quantityNumber) && quantityNumber > 0 ? quantityNumber : 0,
    ...(shortage !== null ? { missingQuantity: shortage } : {}),
    // A zero cost in this report means "not supplied", not a free product.
    costUsd: Number.isFinite(costNumber) && costNumber > 0 ? costNumber.toFixed(2) : null,
    issues,
  };
}

function findCell(record: string[], value: string, after = 0): number {
  return record.findIndex((cell, index) => index >= after && cell.trim().toLocaleLowerCase('en-US') === value.toLocaleLowerCase('en-US'));
}

// ---------------------------------------------------------------------------
// Organized layout: one product per row with a named header row.
// family,sub_family,category,product_name,sku,quantity,brand,key_features,
// power_w,capacity_l,laundry_capacity_kg,screen_size_inches,panel_technology,
// resolution,refresh_rate_hz,color,review_status,review_notes,...
// It carries no cost; a missing cost never blocks the row.

type OrganizedHeader = Map<string, number>;

const SPECIFICATION_COLUMNS: Array<[column: string, label: string, unit?: string]> = [
  ['power_w', 'Power', 'W'],
  ['capacity_l', 'Capacity', 'L'],
  ['laundry_capacity_kg', 'Laundry capacity', 'kg'],
  ['screen_size_inches', 'Screen size', '"'],
  ['panel_technology', 'Panel'],
  ['resolution', 'Resolution'],
  ['refresh_rate_hz', 'Refresh rate', 'Hz'],
  ['color', 'Color'],
];

function organizedHeader(record: string[] | undefined): OrganizedHeader | null {
  if (!record) return null;
  const header = new Map(record.map((cell, index) => [cell.trim().toLocaleLowerCase('en-US'), index] as const));
  return header.has('product_name') && header.has('sku') && header.has('quantity') ? header : null;
}

function parseOrganizedRecords(records: string[][], header: OrganizedHeader): ParsedProductImportRow[] {
  return records.map((record, index) => parseOrganizedRecord(record, header, index + 1));
}

function parseOrganizedRecord(record: string[], header: OrganizedHeader, rowNumber: number): ParsedProductImportRow {
  const cell = (column: string) => {
    const index = header.get(column);
    return index === undefined ? '' : (record[index] ?? '').trim().replace(/\s+/g, ' ');
  };
  const externalCode = cell('sku');
  const description = cell('product_name');
  const rawQuantity = cell('quantity');
  const quantityNumber = parseImportNumber(rawQuantity);
  const family = cell('family');
  const issues: string[] = [];
  if (!externalCode) issues.push('Product code is required');
  if (externalCode.length > 120) issues.push('Product code cannot exceed 120 characters');
  if (!description) issues.push('Product description is required');
  if (description.length > 200) issues.push('Product description cannot exceed 200 characters');
  const shortage = negativeShortage(rawQuantity);
  if (shortage === null && (!rawQuantity || !Number.isInteger(quantityNumber) || quantityNumber < 0 || quantityNumber > 100_000)) issues.push(QUANTITY_ISSUE);

  const specifications = SPECIFICATION_COLUMNS.flatMap(([column, label, unit]) => {
    const value = cell(column);
    if (!value) return [];
    const withUnit = unit && /^\d+(?:\.\d+)?$/.test(value) ? (unit === '"' ? `${value}"` : `${value} ${unit}`) : value;
    return [{ label, value: withUnit.slice(0, 256) }];
  });
  const keyFeatures = cell('key_features');
  return {
    rowNumber,
    family: family || 'Unclassified',
    externalCode,
    description,
    brand: cell('brand') || null,
    quantity: issues.includes(QUANTITY_ISSUE) || shortage !== null ? 0 : quantityNumber,
    ...(issues.includes(QUANTITY_ISSUE) ? { fileQuantity: rawQuantity } : {}),
    ...(shortage !== null ? { missingQuantity: shortage } : {}),
    costUsd: null,
    issues,
    layout: 'ORGANIZED',
    categoryCandidates: [...new Set([cell('category'), cell('sub_family'), family].filter(Boolean))],
    specifications,
    specificationNotes: keyFeatures ? keyFeatures.slice(0, 4000) : null,
    reviewStatus: cell('review_status') || null,
    reviewNotes: cell('review_notes') || null,
  };
}
