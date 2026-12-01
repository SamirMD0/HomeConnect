/**
 * The one date format of the redesigned screens: "29 Sep" within the current
 * year, "29 Sep 2025" otherwise. Business dates (`YYYY-MM-DD`, or an ISO
 * timestamp whose date part is used) are read without timezone shifts.
 * Anything that is not a date (half-typed input) is returned unchanged.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function displayDate(value: string | null | undefined, today = new Date()): string {
  if (!value) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!match) return value;
  const [, year, month, day] = match;
  const name = MONTHS[Number(month) - 1];
  if (!name || Number(day) < 1 || Number(day) > 31) return value;
  const short = `${Number(day)} ${name}`;
  return Number(year) === today.getFullYear() ? short : `${short} ${year}`;
}

/** "1 Jun – 28 Nov" (years added only when not the current year). */
export function displayRange(from: string, to: string, today = new Date()) {
  return `${displayDate(from, today)} – ${displayDate(to, today)}`;
}
