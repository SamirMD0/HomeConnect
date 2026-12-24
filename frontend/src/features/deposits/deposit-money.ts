import type { Currency } from '../treasury/types';

/** Whole cents, so comparing two amounts never meets a rounding error. */
export const toCents = (value: string) => Math.round(Number(value || 0) * 100);
export const fromCents = (cents: number, currency: Currency) => currency === 'LBP' ? String(Math.round(cents / 100)) : (cents / 100).toFixed(2);
export const amountPattern = (currency: Currency) => currency === 'LBP' ? '[0-9]+' : '[0-9]+(\\.[0-9]{1,2})?';
