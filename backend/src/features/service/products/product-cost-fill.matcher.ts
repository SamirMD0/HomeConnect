import { ValidationError } from '../../../lib/errors';
import { classifyMatch, codeKey, extractFeatures, nameSimilarity, NAME_SIMILARITY_THRESHOLD, normalizeMatchText, stripCodeFromName } from './product-import.matcher';
import { MAX_PRODUCT_IMPORT_BYTES, normalizeExternalCode, parseCsvRecords, parseImportNumber, parseProductInventoryCsv } from './product-import.parser';

/**
 * Pure rules for "Fill missing costs". A product is matched by its code and its
 * name only; family, category, sub-family and brand are never looked at.
 */

export interface CostSource {
  code: string;
  name: string;
  costUsd: string;
  origin: 'CSV' | 'APP';
  /** Set for APP sources, so a product never matches itself. */
  productId?: string;
}

export interface CostTarget {
  productId: string;
  /** Model and import codes; the first one is shown. */
  codes: string[];
  name: string;
}

export interface CostOption {
  costUsd: string;
  origin: 'CSV' | 'APP';
  code: string;
  name: string;
  nameMatches: boolean;
}

export interface CostMatch {
  /** MATCH: code and name agree on one cost. CHECK: the admin must decide. */
  status: 'MATCH' | 'CHECK';
  reason: 'NAME_DIFFERS' | 'DIFFERENT_COSTS' | null;
  options: CostOption[];
}

const MAX_COST = 9_999_999_999;
const CODE_HEADERS = ['sku', 'code', 'product code', 'item code', 'model', 'id', 'product id'];
const NAME_HEADERS = ['product name', 'name', 'description', 'item name', 'product'];
const COST_HEADERS = ['cost usd', 'cost', 'cost price', 'unit cost', 'purchase price', 'cost price usd', 'average cost'];

const headerKey = (value: string) => value.trim().toLocaleLowerCase('en-US').replace(/[_\s]+/g, ' ').replace(/[()$]/g, '').trim();

function costText(value: number): string | null {
  // A zero cost means "not supplied", never a free product.
  if (!Number.isFinite(value) || value <= 0 || value > MAX_COST) return null;
  const text = value.toFixed(2);
  return Number(text) > 0 ? text : null;
}

/** Reads any CSV with code, name and cost columns, or the old stock report. */
export function parseCostCsv(csvText: string): { sources: CostSource[]; rowsWithoutCost: number } {
  if (Buffer.byteLength(csvText, 'utf8') > MAX_PRODUCT_IMPORT_BYTES) throw new ValidationError('CSV file cannot exceed 750 KB');
  const records = parseCsvRecords(csvText.replace(/^\uFEFF/, ''));
  const sources: CostSource[] = [];
  let rowsWithoutCost = 0;
  const add = (code: string, name: string, cost: string | null) => {
    if (!code || !name) return;
    if (cost) sources.push({ code, name, costUsd: cost, origin: 'CSV' });
    else rowsWithoutCost += 1;
  };

  for (const [index, record] of records.slice(0, 15).entries()) {
    const keys = record.map(headerKey);
    const find = (names: string[]) => names.map((name) => keys.indexOf(name)).find((position) => position >= 0) ?? -1;
    const [code, name, cost] = [find(CODE_HEADERS), find(NAME_HEADERS), find(COST_HEADERS)];
    // The old report repeats its labels, including "Family:", on every row.
    if (code < 0 || name < 0 || keys.includes('family:')) continue;
    if (cost < 0) throw new ValidationError('This file has no cost column. Add a column named "cost" next to the product code and name.');
    for (const row of records.slice(index + 1)) {
      add((row[code] ?? '').trim(), (row[name] ?? '').trim(), costText(parseImportNumber((row[cost] ?? '').replace('$', ''))));
    }
    return { sources, rowsWithoutCost };
  }

  for (const row of parseProductInventoryCsv(csvText)) add(row.externalCode, row.description, row.costUsd);
  return { sources, rowsWithoutCost };
}

/** Same product name: alike wording, and no size, power or colour that contradicts it. */
export function costNamesAgree(left: { code: string; name: string }, right: { code: string; name: string }): boolean {
  const a = stripCodeFromName(left.name, left.code);
  const b = stripCodeFromName(right.name, right.code);
  // "28cm" and "28 CM", or "3-in-1" and "3IN1", are the same words.
  const compact = (name: string) => normalizeMatchText(name).replace(/[^\p{L}\p{N}]/gu, '');
  if (compact(a) && compact(a) === compact(b)) return true;
  if (nameSimilarity(a, b) < NAME_SIMILARITY_THRESHOLD) return false;
  const first = extractFeatures(a);
  const second = extractFeatures(b);
  const contradicts = [...first.measures].some(([unit, values]) => {
    const other = second.measures.get(unit);
    return other !== undefined && ![...values].some((value) => other.has(value));
  });
  // Codes are already known to agree; compare the names alone for the colours.
  return !contradicts && classifyMatch({ name: a }, { name: b }).bucket !== 'DIFFERENT';
}

export class CostSourceIndex {
  private readonly exact = new Map<string, CostSource[]>();
  private readonly loose = new Map<string, CostSource[]>();

  constructor(sources: CostSource[]) {
    const add = (map: Map<string, CostSource[]>, key: string, source: CostSource) => {
      if (!key) return;
      const list = map.get(key);
      if (list) list.push(source); else map.set(key, [source]);
    };
    for (const source of sources) {
      add(this.exact, normalizeExternalCode(source.code), source);
      add(this.loose, codeKey(source.code), source);
    }
  }

  match(target: CostTarget): CostMatch | null {
    const lookup = (map: Map<string, CostSource[]>, key: (code: string) => string) =>
      [...new Set(target.codes.flatMap((code) => map.get(key(code)) ?? []))].filter((source) => source.productId !== target.productId);
    // "FJ-306" and "FJ306" can be two products, so an exact code always wins.
    const exact = lookup(this.exact, normalizeExternalCode);
    const found = exact.length ? exact : lookup(this.loose, codeKey);
    if (!found.length) return null;

    const options = new Map<string, CostOption>();
    for (const source of found) {
      const nameMatches = costNamesAgree({ code: source.code, name: target.name }, source);
      const known = options.get(source.costUsd);
      if (!known || (nameMatches && !known.nameMatches)) {
        options.set(source.costUsd, { costUsd: source.costUsd, origin: source.origin, code: source.code, name: source.name, nameMatches });
      }
    }
    const matching = [...options.values()].filter((option) => option.nameMatches);
    if (matching.length === 1) return { status: 'MATCH', reason: null, options: matching };
    if (matching.length > 1) return { status: 'CHECK', reason: 'DIFFERENT_COSTS', options: matching };
    return { status: 'CHECK', reason: 'NAME_DIFFERS', options: [...options.values()] };
  }
}
