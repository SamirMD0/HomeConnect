import type { Currency } from './types';

function cents(value: string): bigint | null {
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value)) return null;
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return negative ? -result : result;
}
function decimal(value: bigint): string {
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}
export function countDifference(
  counted: string,
  expected: string,
  currency: Currency
): string | null {
  const a = cents(counted);
  const b = cents(expected);
  if (a === null || b === null || (currency === 'LBP' && (a % 100n !== 0n || b % 100n !== 0n)))
    return null;
  return decimal(a - b);
}
export function exactMoney(value: string, currency: Currency): string {
  const parsed = cents(value);
  if (parsed === null) return '—';
  const [whole, fraction] = decimal(parsed).split('.');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${currency === 'USD' ? `.${fraction}` : ''} ${currency}`;
}
export function treasuryDate(value: string): string {
  const [year, month, day] = value.slice(0, 10).split('-');
  return year && month && day ? `${day}/${month}/${year}` : '—';
}
export const kindLabels = {
  CHEQUE_WALLET: 'Cheque wallet / محفظة شيكات',
  CUSTODY: 'Custody / عهدة',
  BRANCH_CASH: 'Branch cash / نقد الفرع',
  BANK: 'Bank / مصرف',
};
export const typeLabels: Record<string, string> = {
  RECEIPT: 'Receipt / قبض',
  PAYMENT: 'Payment / صرف',
  TRANSFER: 'Transfer / تحويل',
  OPENING: 'Opening / افتتاح',
  ADJUSTMENT: 'Adjustment / تسوية',
  REVERSAL: 'Reversal / عكس',
};
export const statusLabels: Record<string, string> = {
  POSTED: 'Posted / مرحّل',
  PENDING: 'Pending / بانتظار الاستلام',
  REJECTED: 'Rejected / مرفوض',
  REVERSED: 'Reversed / معكوس',
};
