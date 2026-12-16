import { Currency, Prisma } from '@prisma/client';
import { fromBaseAmount, parseMoney, sumMoney, toBaseAmount } from '../../financial/domain/money';

type Decimal = Prisma.Decimal;
export interface SplitPayment { currency: Currency; amount: string }

/**
 * A split payment counted in the sale's currency. A payment in the other
 * currency converts at the day's rate (books are kept in USD):
 * LBP into a USD sale = LBP / rate, rounded to the cent (the same figure as the
 * payment's own USD base, so the receivable clears exactly); USD into an LBP
 * sale = USD × rate, rounded to the whole lira.
 */
export function inSaleCurrency(payment: SplitPayment, saleCurrency: Currency, lbpRate: string | Decimal): Decimal {
  if (payment.currency === saleCurrency) return parseMoney(payment.amount, saleCurrency);
  if (saleCurrency === Currency.USD) return toBaseAmount(payment.amount, Currency.LBP, lbpRate, Prisma.Decimal.ROUND_HALF_UP);
  return fromBaseAmount(payment.amount, Currency.LBP, lbpRate, Prisma.Decimal.ROUND_HALF_UP);
}

/** The paid figure the sales order engine receives, in the sale currency. */
export function paidInSaleCurrency(payments: SplitPayment[], saleCurrency: Currency, lbpRate: string | Decimal): string {
  const total = sumMoney(payments.map((payment) => inSaleCurrency(payment, saleCurrency, lbpRate)), saleCurrency);
  return total.toFixed(saleCurrency === Currency.LBP ? 0 : 2);
}

/** The rate stored on a payment row: 1 for USD, the day's rate for LBP. */
export function paymentRate(currency: Currency, lbpRate: string | Decimal): Decimal {
  return currency === Currency.USD ? new Prisma.Decimal(1) : new Prisma.Decimal(lbpRate.toString());
}
