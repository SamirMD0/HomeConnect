import { Currency } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { fromBaseAmount, toBaseAmount } from './money';

/** The original payment and its voucher retain the full received amount. */
export function splitAdvanceOverpayment(input: { paymentAmount: Decimal; convertedAmount: Decimal; remaining: Decimal;
  paymentCurrency: Currency; obligationCurrency: Currency; rate: Decimal; keepExtra?: boolean }) {
  if (!input.keepExtra || input.convertedAmount.lte(input.remaining)) return { obligationAmount: input.convertedAmount,
    paymentAllocated: input.paymentAmount, advanceAmount: new Decimal(0) };
  const obligationAmount = Decimal.max(new Decimal(0), input.remaining);
  const convertedBack = input.paymentCurrency === input.obligationCurrency ? obligationAmount
    : input.paymentCurrency === 'USD' ? toBaseAmount(obligationAmount, Currency.LBP, input.rate, Decimal.ROUND_HALF_UP)
      : fromBaseAmount(obligationAmount, Currency.LBP, input.rate, Decimal.ROUND_HALF_UP);
  const paymentAllocated = Decimal.min(input.paymentAmount, convertedBack);
  return { obligationAmount, paymentAllocated, advanceAmount: input.paymentAmount.minus(paymentAllocated) };
}
