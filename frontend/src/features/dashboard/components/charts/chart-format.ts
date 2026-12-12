import { formatMoney } from '../../../customer-financial/utils/financial-format';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Axis and label money: "$950", "$1.5K", "$80K", "$2.5M". */
export function formatCompactMoney(value: number): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  const compact = (n: number, suffix: string) => {
    const digits = n >= 10 ? 0 : 1;
    return `${Number(n.toFixed(digits))}${suffix}`;
  };
  if (abs >= 1_000_000) return `${sign}$${compact(abs / 1_000_000, 'M')}`;
  if (abs >= 1_000) return `${sign}$${compact(abs / 1_000, 'K')}`;
  return `${sign}$${Math.round(abs)}`;
}

/** Tooltip money: exact, with cents. Accepts the API's decimal strings or numbers. */
export function formatTooltipMoney(value: number | string): string {
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(numeric)) return formatMoney(String(value));
  return formatMoney(numeric.toFixed(2));
}

export function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

/** "2026-10-26" -> "Oct 26", "2026-10" -> "Oct 2026"; anything else unchanged. */
export function formatAxisDate(value: string): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) return `${MONTHS[Number(day[2]) - 1]} ${Number(day[3])}`;
  const month = /^(\d{4})-(\d{2})$/.exec(value);
  if (month) return `${MONTHS[Number(month[2]) - 1]} ${month[1]}`;
  return value;
}
