/**
 * Pure product matching for the CSV import. No database access here, so every
 * rule is unit-tested with inline strings.
 *
 *  SAME       same code (loosely normalized) or same model; never across two
 *             different brands. The import suggests "merge into existing".
 *  DIFFERENT  names look alike, but a number with a unit, a colour, the model
 *             code or the brand differs. Always a new product; never merged.
 *  POSSIBLE   a fuzzy name match with nothing that tells the two apart. Shown
 *             side by side; the default is "add as new". Never auto-merged.
 *  NONE       not similar.
 */

export type MatchBucket = 'SAME' | 'DIFFERENT' | 'POSSIBLE' | 'NONE';

export interface MatchSubject {
  /** The import code (CSV sku/code) or the product's model. */
  code?: string | null;
  name: string;
  brand?: string | null;
}

export interface MatchResult {
  bucket: MatchBucket;
  similarity: number;
  reasons: string[];
}

/** Similarity at or above which two names count as "alike". */
export const NAME_SIMILARITY_THRESHOLD = 0.75;

// ----------------------------------------------------------------------------
// Normalization

const ARABIC_DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭ]/g;

/** Strips diacritics and tatweel and unifies alef forms, ta marbuta and ya. */
export function normalizeArabic(value: string): string {
  return value
    .replace(ARABIC_DIACRITICS, '')
    .replace(/ـ/g, '')
    .replace(/[آأإٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
}

export function normalizeMatchText(value: string | null | undefined): string {
  return normalizeArabic((value ?? '').normalize('NFKC'))
    .toLocaleUpperCase('en-US')
    .replace(/[×✕]/g, 'X')
    .replace(/[‘’“”″]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Upper-case letters and digits only: "rf-607" and "RF 607" are one code. */
export function codeKey(value: string | null | undefined): string {
  return normalizeMatchText(value).replace(/[^\p{L}\p{N}]/gu, '');
}

/** A model only distinguishes products when it looks like a code. */
export function isDistinguishingCode(value: string | null | undefined): boolean {
  const key = codeKey(value);
  return key.length >= 3 && /\p{N}/u.test(key);
}

/** Brands compare whole: a brand that only shares a prefix is another brand. */
export function brandKey(value: string | null | undefined): string {
  return normalizeMatchText(value).toLocaleLowerCase('en-US');
}

/** Drops the "- CODE" suffix the organized file appends to every name. */
export function stripCodeFromName(name: string, code?: string | null): string {
  const text = name.trim();
  if (!code?.trim()) return text;
  const escaped = code.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`\\s*[-–—]\\s*${escaped}\\s*$`, 'iu'), '').trim() || text;
}

// ----------------------------------------------------------------------------
// Distinguishing features

type Unit = 'W' | 'BTU' | 'KG' | 'G' | 'L' | 'ML' | 'CM' | 'INCH' | 'RPM' | 'V' | 'MAH' | 'HZ' | 'CUFT' | 'BAR' | 'GB'
  | 'PCS' | 'DOOR' | 'BURNER' | 'SPEED' | 'STEP' | 'IN1' | 'K' | 'DIM' | 'HP' | 'TON';

const MEASURE_PATTERNS: Array<[RegExp, Unit, number]> = [
  // Dimensions first, so "33X105CM" is not also read as 105 cm.
  [/(?<![\p{L}\p{N}.])(\d+(?:\.\d+)?\s*X\s*\d+(?:\.\d+)?(?:\s*X\s*\d+(?:\.\d+)?)?)\s*(?:CM|MM|M)?(?![\p{L}\p{N}])/gu, 'DIM', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*KW(?![\p{L}])/gu, 'W', 1000],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:W|WATTS?|واط)(?![\p{L}])/gu, 'W', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:[.,]\d+)?)\s*BTU(?![\p{L}])/gu, 'BTU', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:KG|KGS|KILO|كغ|كيلو)(?![\p{L}])/gu, 'KG', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:GR|GRAM|GRAMS)(?![\p{L}])/gu, 'G', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:ML)(?![\p{L}])/gu, 'ML', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:L|LT|LTR|LITERS?|LITRES?|ليتر|لتر)(?![\p{L}])/gu, 'L', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*MM(?![\p{L}])/gu, 'CM', 0.1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:CM|سم)(?![\p{L}])/gu, 'CM', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:M|METERS?|METRES?|متر)(?![\p{L}])/gu, 'CM', 100],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:"|INCH(?:ES)?|بوصه|انش)/gu, 'INCH', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*RPM(?![\p{L}])/gu, 'RPM', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:V|VOLTS?)(?![\p{L}])/gu, 'V', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*MAH(?![\p{L}])/gu, 'MAH', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*HZ(?![\p{L}])/gu, 'HZ', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:CF|CU\.?\s*FT|FT3?)(?![\p{L}])/gu, 'CUFT', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*BAR(?![\p{L}])/gu, 'BAR', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*(?:GB|TB)(?![\p{L}])/gu, 'GB', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*HP(?![\p{L}])/gu, 'HP', 1],
  [/(?<![\p{N}.A-WYZ])(\d+(?:\.\d+)?)\s*TONS?(?![\p{L}])/gu, 'TON', 1],
  [/(?<![\p{N}.A-WYZ])(\d+)\s*(?:PCS|PC|PIECES?|PCES|قطعه)(?![\p{L}])/gu, 'PCS', 1],
  [/(?<![\p{N}.A-WYZ])(\d+)\s*-?\s*DOORS?(?![\p{L}])/gu, 'DOOR', 1],
  [/(?<![\p{N}.A-WYZ])(\d+)\s*(?:BURNERS?|BURNNERS?|عيون)(?![\p{L}])/gu, 'BURNER', 1],
  [/(?<![\p{N}.A-WYZ])(\d+)\s*SPEEDS?(?![\p{L}])/gu, 'SPEED', 1],
  [/(?<![\p{N}.A-WYZ])(\d+)\s*STEPS?(?![\p{L}])/gu, 'STEP', 1],
  [/(?<![\p{N}.A-WYZ])(\d+)\s*-?\s*IN\s*-?\s*1(?![\p{N}])/gu, 'IN1', 1],
  [/(?<![\p{L}\p{N}])(\d+)K(?![\p{L}\p{N}])/gu, 'K', 1],
];

const UNIT_LABEL: Record<Unit, string> = {
  W: 'W', BTU: 'BTU', KG: 'kg', G: 'g', L: 'L', ML: 'ml', CM: 'cm', INCH: 'inch', RPM: 'RPM', V: 'V', MAH: 'mAh', HZ: 'Hz',
  CUFT: 'cu ft', BAR: 'bar', GB: 'GB', PCS: 'pcs', DOOR: 'doors', BURNER: 'burners', SPEED: 'speeds', STEP: 'steps', IN1: 'in 1', K: 'K', DIM: '', HP: 'HP', TON: 'ton',
};

export interface ExtractedFeatures {
  measures: Map<Unit, Set<string>>;
  colours: Set<string>;
  /** The name with measures removed, for model-code and token comparison. */
  rest: string;
}

const COLOURS: Array<[string, RegExp]> = [
  ['black', /\b(?:BLACK|BLK)\b|اسود/u],
  ['white', /\bWHITE\b|ابيض/u],
  ['silver', /\bSILVER\b|فضي/u],
  ['grey', /\b(?:GREY|GRAY|GRAPHITE|ANTHRACITE|ANTRACHIT)\b|رمادي/u],
  ['red', /\b(?:RED|BURGUNDY)\b|احمر/u],
  ['blue', /\b(?:BLUE|NAVY)\b|ازرق/u],
  ['green', /\b(?:GREEN|MINT)\b|اخضر/u],
  ['gold', /\b(?:GOLD|GOLDEN)\b|ذهبي/u],
  ['rose', /\b(?:ROSE|PINK)\b|زهري/u],
  ['beige', /\b(?:BEIGE|CREAM|IVORY)\b|بيج/u],
  ['brown', /\bBROWN\b|بني/u],
  ['purple', /\b(?:PURPLE|VIOLET|LILAC)\b/u],
  ['yellow', /\bYELLOW\b|اصفر/u],
  ['orange', /\bORANGE\b/u],
  ['inox', /\b(?:INOX|STAINLESS LOOK)\b/u],
];

function formatNumber(raw: string, factor: number): string {
  const value = Number(raw.replace(',', '').replace(/\s+/g, '')) * factor;
  return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : raw;
}

export function extractFeatures(name: string): ExtractedFeatures {
  let rest = normalizeMatchText(name);
  const measures = new Map<Unit, Set<string>>();
  for (const [pattern, unit, factor] of MEASURE_PATTERNS) {
    rest = rest.replace(pattern, (_match, raw: string) => {
      const value = unit === 'DIM'
        ? raw.split(/\s*X\s*/).map((part) => formatNumber(part, 1)).join('x')
        : formatNumber(raw, factor);
      const values = measures.get(unit) ?? new Set<string>();
      values.add(value);
      measures.set(unit, values);
      return ' ';
    });
  }
  const colours = new Set(COLOURS.filter(([, pattern]) => pattern.test(rest)).map(([colour]) => colour));
  return { measures, colours, rest: rest.replace(/\s+/g, ' ').trim() };
}

/** Code-like tokens left in a name once measures are gone: letters with digits, or 4+ digits. */
export function nameCodeTokens(rest: string): Set<string> {
  return new Set(rest.split(/[^\p{L}\p{N}-]+/u)
    .map((token) => token.replace(/-/g, ''))
    .filter((token) => (token.length >= 3 && /\p{N}/u.test(token) && /\p{L}/u.test(token)) || /^\p{N}{4,}$/u.test(token)));
}

function measureLabel(unit: Unit, values: Set<string>) {
  const list = [...values].sort().join('/');
  return unit === 'DIM' ? list : unit === 'INCH' ? `${list}"` : unit === 'IN1' ? `${list}-in-1` : `${list} ${UNIT_LABEL[unit]}`;
}

// ----------------------------------------------------------------------------
// Name similarity

const STOP_TOKENS = new Set(['THE', 'AND', 'WITH', 'FOR', 'OF', 'DE', 'COLOR', 'COLOUR', '-', '&', '+']);

export function nameTokens(name: string): string[] {
  return normalizeMatchText(name)
    .split(/[^\p{L}\p{N}.]+/u)
    .map((token) => token.replace(/^\.+|\.+$/g, ''))
    .filter((token) => token && !STOP_TOKENS.has(token));
}

/** Dice coefficient over name tokens (multiset), 0..1. */
export function nameSimilarity(left: string, right: string): number {
  const a = nameTokens(left);
  const b = nameTokens(right);
  if (!a.length || !b.length) return 0;
  const counts = new Map<string, number>();
  a.forEach((token) => counts.set(token, (counts.get(token) ?? 0) + 1));
  let shared = 0;
  for (const token of b) {
    const count = counts.get(token) ?? 0;
    if (count > 0) { shared += 1; counts.set(token, count - 1); }
  }
  return (2 * shared) / (a.length + b.length);
}

// ----------------------------------------------------------------------------
// Classification

/**
 * Classifies two products. `left` is usually the CSV row, `right` the
 * existing product (or another CSV row). `sameIdentifier` is true when the
 * code is already attached to `right` from the same source system.
 */
export function classifyMatch(left: MatchSubject, right: MatchSubject, options: { sameIdentifier?: boolean } = {}): MatchResult {
  const leftName = stripCodeFromName(left.name, left.code);
  const rightName = stripCodeFromName(right.name, right.code);
  const similarity = Math.round(nameSimilarity(baseName(leftName), baseName(rightName)) * 1000) / 1000;
  const leftBrand = brandKey(left.brand);
  const rightBrand = brandKey(right.brand);
  const brandsDiffer = Boolean(leftBrand && rightBrand && leftBrand !== rightBrand);
  const leftCode = isDistinguishingCode(left.code) ? codeKey(left.code) : '';
  const rightCode = isDistinguishingCode(right.code) ? codeKey(right.code) : '';

  if (options.sameIdentifier) return { bucket: 'SAME', similarity, reasons: ['Same import code'] };
  if ((leftCode && leftCode === rightCode) || (leftBrand === rightBrand && normalizeMatchText(left.code) && normalizeMatchText(left.code) === normalizeMatchText(right.code))) {
    return brandsDiffer
      ? { bucket: 'DIFFERENT', similarity, reasons: [`Same model, but brand ${left.brand} vs ${right.brand}`] }
      : { bucket: 'SAME', similarity, reasons: [leftBrand && rightBrand ? 'Same brand and model' : 'Same model'] };
  }
  if (similarity < NAME_SIMILARITY_THRESHOLD) return { bucket: 'NONE', similarity, reasons: [] };

  const reasons: string[] = [];
  const a = extractFeatures(leftName);
  const b = extractFeatures(rightName);
  for (const [unit, values] of a.measures) {
    const other = b.measures.get(unit);
    if (other && !sameSet(values, other)) reasons.push(`${measureLabel(unit, values)} vs ${measureLabel(unit, other)}`);
  }
  if (a.colours.size && b.colours.size && !sameSet(a.colours, b.colours)) {
    reasons.push(`Colour ${[...a.colours].join('/')} vs ${[...b.colours].join('/')}`);
  }
  if (leftCode && rightCode) reasons.push(`Model ${left.code!.trim()} vs ${right.code!.trim()}`);
  else {
    const leftTokens = nameCodeTokens(a.rest);
    const rightTokens = nameCodeTokens(b.rest);
    if (leftTokens.size && rightTokens.size && ![...leftTokens].some((token) => rightTokens.has(token))) {
      reasons.push(`Model ${[...leftTokens].join('/')} vs ${[...rightTokens].join('/')}`);
    }
  }
  if (brandsDiffer) reasons.push(`Brand ${left.brand} vs ${right.brand}`);
  return reasons.length
    ? { bucket: 'DIFFERENT', similarity, reasons }
    : { bucket: 'POSSIBLE', similarity, reasons: [`Names ${Math.round(similarity * 100)}% alike, nothing tells them apart`] };
}

/**
 * The name without what tells products apart (measures, colours, code-like
 * tokens), so "Blender Black" and "Blender White" are recognised as alike
 * before the colour check marks them different.
 */
export function baseName(name: string): string {
  const { rest } = extractFeatures(name);
  const codes = nameCodeTokens(rest);
  let text = rest;
  for (const [, pattern] of COLOURS) text = text.replace(new RegExp(pattern.source, 'gu'), ' ');
  return text.split(/\s+/).filter((token) => !codes.has(token.replace(/[^\p{L}\p{N}]/gu, ''))).join(' ').trim();
}

function sameSet<T>(left: Set<T>, right: Set<T>) {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

// ----------------------------------------------------------------------------
// Candidate search over many products, without comparing every pair.

export interface IndexedSubject<T> { subject: MatchSubject; value: T }

export class MatchIndex<T> {
  private readonly byToken = new Map<string, number[]>();
  private readonly byCode = new Map<string, number[]>();

  constructor(private readonly items: IndexedSubject<T>[]) {
    items.forEach((item, index) => {
      for (const token of new Set(nameTokens(baseName(stripCodeFromName(item.subject.name, item.subject.code))))) {
        const list = this.byToken.get(token) ?? [];
        list.push(index);
        this.byToken.set(token, list);
      }
      if (item.subject.code) {
        const key = codeKey(item.subject.code);
        this.byCode.set(key, [...(this.byCode.get(key) ?? []), index]);
      }
    });
  }

  /** Items sharing the code, or enough name tokens to possibly pass the threshold. */
  candidates(subject: MatchSubject): IndexedSubject<T>[] {
    const tokens = [...new Set(nameTokens(baseName(stripCodeFromName(subject.name, subject.code))))];
    const shared = new Map<number, number>();
    for (const token of tokens) {
      const list = this.byToken.get(token);
      // Very common tokens alone never make a match; they still count below.
      if (!list) continue;
      for (const index of list) shared.set(index, (shared.get(index) ?? 0) + 1);
    }
    const result = new Set<number>(subject.code ? this.byCode.get(codeKey(subject.code)) ?? [] : []);
    const needed = Math.max(1, Math.ceil(tokens.length * NAME_SIMILARITY_THRESHOLD / 2));
    for (const [index, count] of shared) if (count >= needed) result.add(index);
    return [...result].map((index) => this.items[index]);
  }
}
