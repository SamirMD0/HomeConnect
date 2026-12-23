import { Currency } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

export interface SupplierLedgerRow {
  id: string; amount: Decimal; baseAmount: Decimal; currency: Currency; direction: string;
  transactionDate: Date; createdAt?: Date; status?: string;
}

/** Weighted opening book value per currency. Reductions consume that currency only.
 * Excess credit starts at the reduction's own saved rate. Historical rows are never rewritten. */
export function supplierLedger(rows: SupplierLedgerRow[]) {
  const native = { USD: new Decimal(0), LBP: new Decimal(0) };
  const book = { USD: new Decimal(0), LBP: new Decimal(0) };
  const entries = new Map<string, { bookEffect: Decimal; openingRate: Decimal | null; balances: { USD: string; LBP: string }; balanceUsd: string }>();
  const balances = () => ({ USD: native.USD.toFixed(2), LBP: native.LBP.toFixed(0) });
  for (const row of [...rows].sort((a, b) => a.transactionDate.getTime() - b.transactionDate.getTime()
    || (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) || a.id.localeCompare(b.id))) {
    const currency = row.currency, sign = row.direction === 'INCREASE_OWED' ? 1 : -1;
    const before = book[currency];
    const openingRate = currency === 'USD' ? new Decimal(1) : !native[currency].isZero() && !before.isZero()
      ? native[currency].div(before).toDecimalPlaces(6) : null;
    if (row.status !== 'REMOVED') {
      const signed = row.amount.mul(sign);
      if (native[currency].isZero() || native[currency].mul(signed).gte(0)) book[currency] = before.plus(row.baseAmount.mul(sign));
      else {
        const consumed = Decimal.min(native[currency].abs(), signed.abs());
        const relief = consumed.eq(native[currency].abs()) ? before : before.mul(consumed).div(native[currency].abs()).toDecimalPlaces(2);
        const excess = signed.abs().minus(consumed);
        book[currency] = before.minus(relief).plus(excess.isZero() ? 0 : row.baseAmount.mul(excess).div(row.amount).mul(sign).toDecimalPlaces(2));
      }
      native[currency] = native[currency].plus(signed);
      if (native[currency].isZero()) book[currency] = new Decimal(0);
    }
    entries.set(row.id, { bookEffect: book[currency].minus(before), openingRate, balances: balances(), balanceUsd: book.USD.plus(book.LBP).toFixed(2) });
  }
  return { balances: balances(), balanceUsd: book.USD.plus(book.LBP).toFixed(2), entries,
    method: 'WEIGHTED_OPENING_BOOK_RATE_PER_CURRENCY' as const };
}

/** Report aggregation retains cash paid separately from native payable relief. */
/** Totals per type and currency. Removed rows may be listed, but they never count. */
export function supplierSummaryRows(rows: Array<SupplierLedgerRow & { supplierId: string; type: string }>) {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) { const group = groups.get(row.supplierId) ?? []; group.push(row); groups.set(row.supplierId, group); }
  const result = new Map<string, { type: string; direction: string; currency: Currency;
    _sum: { baseAmount: Decimal; bookAmount: Decimal; amount: Decimal }; _count: { _all: number } }>();
  for (const group of groups.values()) {
    const ledger = supplierLedger(group);
    for (const row of group) {
      if (row.status === 'REMOVED') continue;
      const key = `${row.type}:${row.direction}:${row.currency}`;
      const value = result.get(key) ?? { type: row.type, direction: row.direction, currency: row.currency,
        _sum: { baseAmount: new Decimal(0), bookAmount: new Decimal(0), amount: new Decimal(0) }, _count: { _all: 0 } };
      value._sum.baseAmount = value._sum.baseAmount.plus(row.baseAmount);
      value._sum.bookAmount = value._sum.bookAmount.plus(ledger.entries.get(row.id)!.bookEffect.abs());
      value._sum.amount = value._sum.amount.plus(row.amount); value._count._all++;
      result.set(key, value);
    }
  }
  return [...result.values()];
}

export function summaryNative(rows: Array<{ currency?: Currency; direction: string; _sum: { amount?: Decimal | null; baseAmount: Decimal | null } }>) {
  const sums = { USD: new Decimal(0), LBP: new Decimal(0) };
  for (const row of rows) { const currency = row.currency ?? 'USD';
    sums[currency] = sums[currency].plus(new Decimal((row._sum.amount ?? row._sum.baseAmount ?? 0).toString()).mul(row.direction === 'INCREASE_OWED' ? 1 : -1)); }
  return { USD: sums.USD.toFixed(2), LBP: sums.LBP.toFixed(0) };
}
