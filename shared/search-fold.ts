/**
 * Arabic-tolerant search on the phone (M10), the same folding as the PC's
 * normalizeSearchTerm / hc_search_normalize: lowercase, strip tashkeel and
 * tatweel, alef variants -> ا, ى -> ي, ة -> ه.
 */
const DIACRITICS = /[\u064B-\u0652\u0640]/g;
const LETTER_FOLD: Record<string, string> = { 'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا', 'ى': 'ي', 'ة': 'ه' };
const FOLDABLE = /[أإآٱىة]/g;

export function foldSearch(input: string | null | undefined): string {
  return (input ?? '').toLowerCase().replace(DIACRITICS, '').replace(FOLDABLE, (char) => LETTER_FOLD[char] ?? char);
}

/** Phone numbers match on digits only, so "03 123 456" finds "03123456". */
export const phoneDigits = (input: string | null | undefined) => (input ?? '').replace(/\D/g, '');

/** True when every word of the query is in the name, code or phone. */
export function matchesSearch(query: string, fields: { name?: string | null; code?: string | null; phone?: string | null }): boolean {
  const words = foldSearch(query).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = foldSearch([fields.name, fields.code, fields.phone].filter(Boolean).join(' '));
  const digits = phoneDigits(fields.phone);
  return words.every((word) => text.includes(word) || (phoneDigits(word).length >= 3 && phoneDigits(word) === word.replace(/[\s-]/g, '') && digits.includes(phoneDigits(word))));
}
