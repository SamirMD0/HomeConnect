/** Placeholder for a money value the server did not send. */
export const MISSING_MONEY = '—';

/** Display-only HALF_UP rounding for six-place USD inventory snapshots.
 * Integer cents avoid losing a rounding boundary in binary floating point. */
export function formatUsdCost(value: string | null | undefined): string {
  if (typeof value !== 'string') return MISSING_MONEY;
  const match = /^(-?)(\d{1,12})(?:\.(\d{1,6}))?$/.exec(value);
  if (!match) return MISSING_MONEY;
  const fraction = (match[3] ?? '').padEnd(6, '0');
  const cents = BigInt(match[2]!) * 100n + BigInt(fraction.slice(0, 2)) + (fraction.charAt(2) >= '5' ? 1n : 0n);
  return formatMoney(`${match[1] && cents > 0n ? '-' : ''}${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`);
}

export function formatMoney(value: string, currency: 'USD' | 'LBP' = 'USD'): string {
  // Typed as string so callers stay honest, but guarded at runtime: a client can
  // outlive the server build that added a field, and one absent optional value
  // must never take down a whole page.
  if (typeof value !== 'string' || value.trim() === '') return MISSING_MONEY;
  const sign = value.startsWith('-') ? '-' : '';
  const normalized = sign ? value.slice(1) : value;
  const [wholePart = '', decimalPart = '00'] = normalized.split('.');
  const withSeparators = wholePart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return currency === 'LBP'
    ? `${sign}${withSeparators} LBP`
    : `${sign}$${withSeparators}.${decimalPart.padEnd(2, '0').slice(0, 2)}`;
}

/** Shared with the desktop customer financial page, without timezone shifts. */
export function formatBusinessDate(value: string | null): string {
  if (!value) return '—';
  const [year, month, day] = value.split('-');
  if (!year || !month || !day) return value;
  return `${day}/${month}/${year}`;
}
export function formatDateTime(value: string): string {
  return new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}
