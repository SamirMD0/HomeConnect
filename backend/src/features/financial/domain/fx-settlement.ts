import { Currency, Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { toBaseAmount } from './money';

export function settlementFx(amount: Decimal, currency: Currency, settlementRate: Decimal, originalRate: Decimal): Decimal | null {
  if (currency === 'USD') return null;
  return toBaseAmount(amount, currency, settlementRate, Decimal.ROUND_HALF_UP)
    .minus(toBaseAmount(amount, currency, originalRate, Decimal.ROUND_HALF_UP)).toDecimalPlaces(2);
}

/** NULL historical snapshots retain the original report calculation. */
export function paymentBookRelief(allocation: { amount: Decimal; paymentAmount?: Decimal; fxDifferenceUsd?: Decimal | null;
  payment: { currency?: Currency; exchangeRate?: Decimal } }): Decimal {
  return toBaseAmount(allocation.paymentAmount ?? allocation.amount, allocation.payment.currency ?? 'USD',
    allocation.payment.exchangeRate ?? new Decimal(1), Decimal.ROUND_HALF_UP).minus(allocation.fxDifferenceUsd ?? 0);
}

export async function allocationFx(tx: Prisma.TransactionClient, data: { paymentId: string; debtId?: string | null;
  installmentId?: string | null; amount: Decimal; paymentAmount?: Decimal }) {
  const [payment, target] = await Promise.all([
    tx.payment.findUniqueOrThrow({ where: { id: data.paymentId }, select: { currency: true, exchangeRate: true } }),
    data.debtId ? tx.debt.findUniqueOrThrow({ where: { id: data.debtId }, select: { currency: true, exchangeRate: true } })
      : tx.installment.findUniqueOrThrow({ where: { id: data.installmentId! }, select: { installmentPlan: { select: { currency: true, exchangeRate: true } } } })
        .then(row => row.installmentPlan),
  ]);
  if (target.currency === 'USD') return null;
  const settled = toBaseAmount(data.paymentAmount ?? data.amount, payment.currency, payment.exchangeRate, Decimal.ROUND_HALF_UP);
  return settled.minus(toBaseAmount(data.amount, target.currency, target.exchangeRate, Decimal.ROUND_HALF_UP)).toDecimalPlaces(2);
}
