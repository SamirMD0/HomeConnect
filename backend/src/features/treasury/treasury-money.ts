import { Currency, Prisma, type TreasuryVoucherType } from '@prisma/client';
import { ValidationError } from '../../lib/errors';

export type TreasuryMoneyInput = string | Prisma.Decimal;
const maximum = new Prisma.Decimal('9999999999999999.99');

/** Validate before storage: PostgreSQL numeric coercion must not round input. */
export function treasuryAmount(input: TreasuryMoneyInput, currency: Currency): Prisma.Decimal {
  const raw = typeof input === 'string' ? input : input.toFixed();
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(raw)) {
    throw new ValidationError('Enter a valid money amount with up to two decimal places / أدخل مبلغًا صالحًا بخانتين عشريتين كحد أقصى');
  }
  const amount = new Prisma.Decimal(raw);
  if (!amount.isFinite() || amount.abs().gt(maximum)) throw new ValidationError('Money amount is outside the supported range');
  if (currency === Currency.LBP && !amount.isInteger()) throw new ValidationError('LBP amounts must be whole numbers / المبالغ بالليرة يجب أن تكون أعدادًا صحيحة');
  return amount;
}

export function voucherAmount(type: TreasuryVoucherType, input: TreasuryMoneyInput, currency: Currency): Prisma.Decimal {
  const amount = treasuryAmount(input, currency);
  if (amount.lt(0) || (amount.isZero() && type !== 'OPENING')) {
    throw new ValidationError('Voucher amount must be positive; only an opening may be zero');
  }
  return amount;
}

export function treasuryBaseUsd(input: TreasuryMoneyInput, currency: Currency, rateInput: TreasuryMoneyInput): Prisma.Decimal {
  const amount = treasuryAmount(input, currency);
  const raw = typeof rateInput === 'string' ? rateInput : rateInput.toFixed();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(raw)) throw new ValidationError('Exchange rate must have at most six decimal places');
  const rate = new Prisma.Decimal(raw);
  if (amount.lt(0) || !rate.isFinite() || rate.lte(0) || rate.gt('999999999999.999999')) throw new ValidationError('A positive valid exchange rate is required');
  if (currency === Currency.USD && !rate.eq(1)) throw new ValidationError('USD vouchers use exchange rate one');
  return treasuryAmount(amount.div(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP), Currency.USD);
}
