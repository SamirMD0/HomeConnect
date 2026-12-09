import { Currency } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { toBaseAmount } from './money';

interface ReturnCredit { amount: Decimal; baseAmount?: Decimal; fxDifferenceUsd?: Decimal | null; createdAt?: Date; salesReturn?: { returnDate: Date } }
interface AdvanceApplication { amount: Decimal; baseUsd: Decimal; fxDifferenceUsd?: Decimal | null; businessDate: Date; appliedAt: Date; voidedAt?: Date | null }
export interface SettlementCredit { amount: Decimal; baseAmount: Decimal; createdAt: Date; businessDate: Date }

/** Advance use reduces the receivable at its original book value; saved FX stays a separate report figure. */
export function settlementCredits(obligation: { returnAllocations?: ReturnCredit[]; advanceApplications?: AdvanceApplication[] }, cutoff?: Date): SettlementCredit[] {
  return [
    ...(obligation.returnAllocations ?? []).filter(row => !cutoff || (row.salesReturn?.returnDate ?? row.createdAt ?? new Date(0)) < cutoff)
      .map(row => ({ amount: row.amount, baseAmount: (row.baseAmount ?? row.amount).minus(row.fxDifferenceUsd ?? 0), createdAt: row.createdAt ?? new Date(0),
        businessDate: row.salesReturn?.returnDate ?? row.createdAt ?? new Date(0) })),
    ...(obligation.advanceApplications ?? []).filter(row => (!cutoff || row.businessDate < cutoff) && (!row.voidedAt || Boolean(cutoff && row.voidedAt >= cutoff)))
      .map(row => ({ amount: row.amount, baseAmount: row.baseUsd.minus(row.fxDifferenceUsd ?? 0), createdAt: row.appliedAt, businessDate: row.businessDate })),
  ];
}

export interface AdvanceBalanceRow {
  amountReceived: Decimal; currency: Currency; exchangeRate: Decimal; businessDate: Date;
  payment?: { voidedAt: Date | null } | null;
  applications: Array<{ advanceAmount: Decimal; businessDate: Date; voidedAt?: Date | null }>;
  refunds: Array<{ amount: Decimal; businessDate: Date }>;
}
export function summarizeAdvances(rows: AdvanceBalanceRow[], cutoff?: Date) {
  const zero = () => ({ USD: new Decimal(0), LBP: new Decimal(0) });
  const received = zero(), applied = zero(), refunded = zero(), held = zero();
  let heldUsd = new Decimal(0);
  for (const row of rows) {
    if (cutoff && row.businessDate >= cutoff) continue;
    const validSource = !row.payment?.voidedAt || Boolean(cutoff && row.payment.voidedAt >= cutoff);
    const original = validSource ? row.amountReceived : new Decimal(0);
    const used = row.applications.filter(app => (!cutoff || app.businessDate < cutoff) && (!app.voidedAt || Boolean(cutoff && app.voidedAt >= cutoff)))
      .reduce((sum, app) => sum.plus(app.advanceAmount), new Decimal(0));
    const returned = row.refunds.filter(refund => !cutoff || refund.businessDate < cutoff).reduce((sum, refund) => sum.plus(refund.amount), new Decimal(0));
    const remaining = original.minus(used).minus(returned);
    received[row.currency] = received[row.currency].plus(original); applied[row.currency] = applied[row.currency].plus(used);
    refunded[row.currency] = refunded[row.currency].plus(returned); held[row.currency] = held[row.currency].plus(remaining);
    heldUsd = heldUsd.plus(toBaseAmount(remaining, row.currency, row.exchangeRate, Decimal.ROUND_HALF_UP));
  }
  const plain = (values: ReturnType<typeof zero>) => ({ USD: values.USD.toFixed(2), LBP: values.LBP.toFixed(0) });
  return { received: plain(received), applied: plain(applied), refunded: plain(refunded), held: plain(held), heldUsd: heldUsd.toFixed(2) };
}

export function summarizeStoreCredit(rows: Array<{ issuedAmount: Decimal; currency: Currency; exchangeRate: Decimal; cancelledAt?: Date | null; applications: Array<{ amount: Decimal }> }>) {
  const held = { USD: new Decimal(0), LBP: new Decimal(0) };
  let usd = new Decimal(0);
  for (const row of rows) {
    if (row.cancelledAt) continue;
    const remaining = row.issuedAmount.minus(row.applications.reduce((sum, app) => sum.plus(app.amount), new Decimal(0)));
    held[row.currency] = held[row.currency].plus(remaining);
    usd = usd.plus(toBaseAmount(remaining, row.currency, row.exchangeRate, Decimal.ROUND_HALF_UP));
  }
  return { held: { USD: held.USD.toFixed(2), LBP: held.LBP.toFixed(0) }, heldUsd: usd.toFixed(2) };
}
