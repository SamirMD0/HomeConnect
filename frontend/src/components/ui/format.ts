const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * "11 Sep 2025". A date-only value is read in UTC so it never shifts a day; a
 * timestamp is read in the shop's own time.
 */
export function formatDisplayDate(value: string | null | undefined, locale: 'en' | 'ar' = 'en'): string {
  if (!value) return '—';
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  if (locale === 'ar') {
    return date.toLocaleDateString('ar-LB', { day: 'numeric', month: 'long', year: 'numeric', ...(dateOnly && { timeZone: 'UTC' }) });
  }
  const [day, month, year] = dateOnly
    ? [date.getUTCDate(), date.getUTCMonth(), date.getUTCFullYear()]
    : [date.getDate(), date.getMonth(), date.getFullYear()];
  return `${String(day).padStart(2, '0')} ${MONTHS[month]} ${year}`;
}
