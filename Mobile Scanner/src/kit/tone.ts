/**
 * Status colours for the pattern kit. Colour only carries meaning:
 * green = money in or done, amber = needs attention, red = late,
 * brand blue = primary or informational, neutral = nothing to flag.
 */
export type KitTone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger';

/** Soft fill + strong text for pills and icon wells. */
export const toneClasses: Record<KitTone, { soft: string; text: string; solid: string; ring: string; bar: string }> = {
  neutral: { soft: 'bg-muted', text: 'text-slate-700', solid: 'bg-slate-500', ring: 'border-transparent', bar: 'bg-slate-300' },
  brand: { soft: 'bg-brand-50', text: 'text-brand-700', solid: 'bg-brand-600', ring: 'border-brand-500', bar: 'bg-brand-500' },
  success: { soft: 'bg-emerald-50', text: 'text-emerald-700', solid: 'bg-emerald-600', ring: 'border-emerald-500', bar: 'bg-emerald-500' },
  warning: { soft: 'bg-amber-50', text: 'text-amber-700', solid: 'bg-amber-500', ring: 'border-amber-500', bar: 'bg-amber-400' },
  danger: { soft: 'bg-red-50', text: 'text-red-700', solid: 'bg-red-600', ring: 'border-red-500', bar: 'bg-red-500' },
};

/** Palette key (for useColors()) of the strong colour of a tone, for icons. */
export const toneColorKey: Record<KitTone, string> = {
  neutral: 'slate-600',
  brand: 'brand-600',
  success: 'emerald-600',
  warning: 'amber-600',
  danger: 'red-600',
};

/**
 * Font size for a hero figure so long amounts fit on one line without
 * relying on adjustsFontSizeToFit (which the web build ignores).
 */
export function heroFontSize(text: string, base = 34, width = 360) {
  const room = Math.max(0.75, Math.min(1.25, width / 360));
  const length = text.length;
  const scaled = length <= 9 ? base : base * (9 / length) ** 0.85;
  return Math.max(18, Math.round(scaled * room));
}

const ALEF = /^[اأإآ]$/;
/** Arabic words often start with "ال" (the); the next letter tells names apart. */
const stripArticle = (word: string) => (word.length > 3 && word.startsWith('ال') ? word.slice(2) : word);

/**
 * Letters for a letter avatar: first letters of the first two words ("FB",
 * "اب"). A lone Arabic alef reads like the digit 1, so a one-word name that
 * starts with alef shows its first two letters instead.
 */
export function initialOf(name: string) {
  // Separators like "-" or "&" are not words: "Elie - DOMINO" is ED.
  const words = name.trim().split(/\s+/).filter((word) => /^[\p{L}\p{N}]/u.test(word)).map(stripArticle);
  if (!words.length) return '?';
  const first = Array.from(words[0]!);
  const second = words[1] ? Array.from(words[1])[0] : undefined;
  if (second) return (first[0]! + second).toLocaleUpperCase();
  if (ALEF.test(first[0]!) && first[1]) return first[0]! + first[1];
  return first[0]!.toLocaleUpperCase();
}

/**
 * Share of each part of a whole, for bar widths only. Amounts arrive as PC
 * strings; this never produces a money figure that is shown to anyone.
 */
export function shares(values: (string | number)[]) {
  const numbers = values.map((value) => {
    const parsed = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  });
  const total = numbers.reduce((sum, value) => sum + value, 0);
  return numbers.map((value) => (total > 0 ? value / total : 0));
}
