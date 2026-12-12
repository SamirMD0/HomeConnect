import { Prisma, type Currency, type TreasuryVoucher } from '@prisma/client';
import { AuthorizationError, ValidationError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { businessDateStartInstant, businessDateToPrisma, parseBusinessDate, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { ExchangeRatesService } from '../financial/exchange-rates/exchange-rates.service';
import { listBoxes, treasuryReadContext, treasurySourceVisible } from './treasury-reads';
import type { TreasuryTx } from './treasury-policy';

export interface TreasuryPeriod { from: string; to: string }
function range(period: TreasuryPeriod) {
  parseBusinessDate(period.from); parseBusinessDate(period.to);
  if (period.from > period.to) throw new ValidationError('The start date must be on or before the end date');
  return { gte: businessDateToPrisma(period.from), lte: businessDateToPrisma(period.to) };
}
const sum = (values: Prisma.Decimal[]) => values.reduce((total, value) => total.plus(value), new Prisma.Decimal(0));

export async function treasuryBalances(tx: TreasuryTx, userId: string, scope: BranchScope) {
  const boxes = await listBoxes(tx, userId, scope);
  const totals = { USD: new Prisma.Decimal(0), LBP: new Prisma.Decimal(0) };
  for (const box of boxes) totals[box.currency] = totals[box.currency].plus(box.balance);
  let rate: Prisma.Decimal | null = null;
  try { rate = await ExchangeRatesService.snapshotFor('LBP', new Date(), tx); }
  catch (error) { if (!(error instanceof ValidationError)) throw error; }
  return { boxes, nativeTotals: { USD: totals.USD.toFixed(2), LBP: totals.LBP.toFixed(0) },
    usdTotalAtTodaysRate: rate ? totals.USD.plus(totals.LBP.div(rate)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2) : totals.LBP.eq(0) ? totals.USD.toFixed(2) : null,
    todayUsdLbpRate: rate?.toFixed(6) ?? null, valuationDate: todayInBusinessTimezone(),
    valuationLabel: "USD equivalent at today's rate / ما يعادل بالدولار حسب سعر اليوم", rateMissing: !rate && !totals.LBP.eq(0) };
}

export async function treasuryMovements(tx: TreasuryTx, userId: string, scope: BranchScope, period: TreasuryPeriod) {
  const { where, actor } = await treasuryReadContext(tx, userId, scope);
  const entries = await tx.treasuryEntry.findMany({ where: { box: where, businessDate: range(period) },
    include: { voucher: true, box: { select: { name: true, kind: true } } }, orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
  type Group = { type: string; currency: Currency; incoming: Prisma.Decimal; outgoing: Prisma.Decimal; usd: Prisma.Decimal; ids: Set<string> };
  const groups = new Map<string, Group>();
  const totals = { USD: { incoming: new Prisma.Decimal(0), outgoing: new Prisma.Decimal(0) }, LBP: { incoming: new Prisma.Decimal(0), outgoing: new Prisma.Decimal(0) } };
  for (const entry of entries) {
    const key = `${entry.voucher.type}:${entry.currency}`;
    const group = groups.get(key) ?? { type: entry.voucher.type, currency: entry.currency, incoming: new Prisma.Decimal(0), outgoing: new Prisma.Decimal(0), usd: new Prisma.Decimal(0), ids: new Set() };
    if (entry.amount.gte(0)) { group.incoming = group.incoming.plus(entry.amount); totals[entry.currency].incoming = totals[entry.currency].incoming.plus(entry.amount); }
    else { group.outgoing = group.outgoing.minus(entry.amount); totals[entry.currency].outgoing = totals[entry.currency].outgoing.minus(entry.amount); }
    group.usd = group.usd.plus(entry.amount.eq(0) ? 0 : entry.amount.gt(0) ? entry.voucher.baseUsd : entry.voucher.baseUsd.negated());
    group.ids.add(entry.voucherId); groups.set(key, group);
  }
  return { period, usdBasis: 'Saved voucher exchange rates / أسعار الصرف المحفوظة في السندات',
    groups: [...groups.values()].map(group => ({ type: group.type, currency: group.currency, moneyIn: group.incoming.toFixed(2), moneyOut: group.outgoing.toFixed(2),
      net: group.incoming.minus(group.outgoing).toFixed(2), snapshotNetUsd: group.usd.toFixed(2), voucherCount: group.ids.size })),
    nativeTotals: { USD: { moneyIn: totals.USD.incoming.toFixed(2), moneyOut: totals.USD.outgoing.toFixed(2), net: totals.USD.incoming.minus(totals.USD.outgoing).toFixed(2) },
      LBP: { moneyIn: totals.LBP.incoming.toFixed(0), moneyOut: totals.LBP.outgoing.toFixed(0), net: totals.LBP.incoming.minus(totals.LBP.outgoing).toFixed(0) } },
    entries: entries.map(entry => ({ id: entry.id, boxId: entry.boxId, boxName: entry.box.name, voucherId: entry.voucherId, number: entry.voucher.number,
      type: entry.voucher.type, sourceType: treasurySourceVisible(actor, entry.voucher) ? entry.voucher.sourceType : 'RESTRICTED', sourceId: treasurySourceVisible(actor, entry.voucher) ? entry.voucher.sourceId : null, canViewVoucher: treasurySourceVisible(actor, entry.voucher), businessDate: prismaDateToBusinessDate(entry.businessDate),
      currency: entry.currency, amount: entry.amount.toFixed(2), snapshotNetUsd: (entry.amount.gte(0) ? entry.voucher.baseUsd : entry.voucher.baseUsd.negated()).toFixed(2) })) };
}

type Source = { sourceType: string; id: string; date: Date; amount: Prisma.Decimal; currency: Currency; rate: Prisma.Decimal; usd: Prisma.Decimal; revision: number; active: boolean; excluded: string | null; sign: 1 | -1; chequeStatus?: string; clearingVoucherId?: string | null };
type Voucher = TreasuryVoucher & { entries: Array<{ boxId: string; amount: Prisma.Decimal }> };
const sourceKey = (type: string, id: string) => `${type}:${id}`;
function validEntries(voucher: Voucher) {
  const expected = [{ boxId: voucher.fromBoxId, amount: voucher.amount.negated() }, { boxId: voucher.toBoxId, amount: voucher.amount }].filter(row => row.boxId);
  return voucher.entries.length === expected.length && expected.every(row => voucher.entries.some(entry => entry.boxId === row.boxId && entry.amount.eq(row.amount)));
}

/** Source lifecycle matching and posted-period flows are shown separately when closed-date corrections shift dates. */
export async function treasuryReconciliation(tx: TreasuryTx, userId: string, scope: BranchScope, period: TreasuryPeriod) {
  const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
  if (actor.role !== 'ADMIN') throw new AuthorizationError('Only administrators may reconcile treasury sources');
  const dates = range(period), branch = { branchId: { in: branchIds } };
  const inPeriodVouchers = await tx.treasuryVoucher.findMany({ where: { ...branch, businessDate: dates, status: { in: ['POSTED', 'REVERSED'] } }, include: { entries: true } });
  const idsFor = (type: string) => inPeriodVouchers.filter(voucher => voucher.sourceType === type && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(voucher.sourceId)).map(voucher => voucher.sourceId);
  const [payments, supplierPayments, refunds, recovered] = await Promise.all([
    tx.payment.findMany({ where: { ...branch, OR: [{ paymentDate: dates }, { id: { in: idsFor('CUSTOMER_PAYMENT') } }] } }),
    tx.supplierTransaction.findMany({ where: { ...branch, type: 'SUPPLIER_PAYMENT', OR: [{ transactionDate: dates }, { id: { in: idsFor('SUPPLIER_PAYMENT') } },
      { cheque: { id: { in: idsFor('CHEQUE_OUT') } } }] }, include: { cheque: true } }),
    tx.cashRefund.findMany({ where: { ...branch, OR: [{ salesReturn: { returnDate: dates } }, { id: { in: idsFor('CUSTOMER_REFUND') } }] }, include: { salesReturn: { select: { returnDate: true } } } }),
    tx.salesReturn.findMany({ where: { ...branch, reversesReturnId: { not: null }, cashRefundRecovered: true, OR: [{ returnDate: dates }, { id: { in: idsFor('RETURN_REVERSAL') } }] } }),
  ]);
  const sources: Source[] = [
    ...payments.map(row => ({ sourceType: 'CUSTOMER_PAYMENT', id: row.id, date: row.paymentDate, amount: row.totalAmount, currency: row.currency, rate: row.exchangeRate, usd: row.baseAmount, revision: row.treasuryRevision, active: !row.voidedAt, excluded: row.treasuryExcludedReason, sign: 1 as const })),
    ...supplierPayments.map(row => ({ sourceType: row.cheque ? 'CHEQUE_OUT' : 'SUPPLIER_PAYMENT', id: row.cheque?.id ?? row.id, date: row.transactionDate, amount: row.amount,
      currency: row.currency, rate: row.exchangeRate, usd: row.baseAmount, revision: row.treasuryRevision, active: row.status === 'ACTIVE', excluded: row.treasuryExcludedReason,
      sign: -1 as const, ...(row.cheque ? { chequeStatus: row.cheque.status, clearingVoucherId: row.cheque.clearingVoucherId } : {}) })),
    ...refunds.map(row => ({ sourceType: 'CUSTOMER_REFUND', id: row.id, date: row.salesReturn.returnDate, amount: row.amount, currency: row.currency, rate: row.exchangeRate, usd: row.baseAmount, revision: 0, active: true, excluded: row.treasuryExcludedReason, sign: -1 as const })),
    ...recovered.map(row => ({ sourceType: 'RETURN_REVERSAL', id: row.id, date: row.returnDate, amount: row.refundableAmount.abs(), currency: row.currency, rate: row.exchangeRate, usd: row.baseRefundableAmount.abs(), revision: 0, active: true, excluded: null, sign: 1 as const })),
  ];
  const vouchers = sources.length ? await tx.treasuryVoucher.findMany({ where: { ...branch, OR: sources.map(source => ({ sourceType: source.sourceType, sourceId: source.id })) }, include: { entries: true } }) : [];
  const grouped = new Map<string, Voucher[]>();
  for (const voucher of vouchers) { const key = sourceKey(voucher.sourceType, voucher.sourceId); grouped.set(key, [...grouped.get(key) ?? [], voucher]); }
  const rows = sources.map(source => {
    const related = grouped.get(sourceKey(source.sourceType, source.id)) ?? [];
    const originals = related.filter(voucher => voucher.type === (source.sign === 1 ? 'RECEIPT' : 'PAYMENT'));
    const live = originals.filter(voucher => voucher.status === 'POSTED');
    const reversed = originals.filter(voucher => voucher.status === 'REVERSED' && validEntries(voucher) && related.some(reverse => reverse.reversesVoucherId === voucher.id && reverse.status === 'POSTED'
      && reverse.amount.eq(voucher.amount) && reverse.currency === voucher.currency && reverse.exchangeRate.eq(voucher.exchangeRate) && reverse.baseUsd.eq(voucher.baseUsd) && validEntries(reverse)));
    const chequeMatched = source.chequeStatus === 'ISSUED' ? source.active && related.length === 0
      : ['CANCELLED', 'BOUNCED'].includes(source.chequeStatus ?? '') ? !source.active && related.length === 0
      : source.chequeStatus === 'CLEARED' ? source.active && related.length === 1 && live.length === 1 && live[0].id === source.clearingVoucherId
        && live[0].amount.eq(source.amount) && live[0].currency === source.currency && validEntries(live[0]) : false;
    const matched = source.excluded ? null : source.chequeStatus ? chequeMatched : source.active
      ? live.length === 1 && live[0].sourceRevision === source.revision && live[0].amount.eq(source.amount) && live[0].currency === source.currency
        && live[0].exchangeRate.eq(source.rate) && live[0].baseUsd.eq(source.usd) && validEntries(live[0]) && reversed.length === originals.length - 1
      : originals.length > 0 && live.length === 0 && reversed.length === originals.length;
    const businessDate = prismaDateToBusinessDate(source.date);
    return { sourceType: source.sourceType, sourceId: source.id, businessDate, inDocumentPeriod: businessDate >= period.from && businessDate <= period.to,
      currency: source.currency, amount: source.amount.toFixed(2), sourceUsd: source.usd.toFixed(2), active: source.active, excludedReason: source.excluded, matched,
      ...(source.chequeStatus ? { chequeStatus: source.chequeStatus } : {}),
      liveVoucherCount: live.length, liveVoucherUsd: sum(live.map(voucher => voucher.baseUsd)).toFixed(2), voucherIds: related.map(voucher => voucher.id),
      postingDates: [...new Set(related.map(voucher => prismaDateToBusinessDate(voucher.businessDate)))] };
  });
  const documentSources = sources.filter(source => { const date = prismaDateToBusinessDate(source.date); return date >= period.from && date <= period.to; });
  const documentNet = sum(documentSources.filter(source => source.active).map(source => source.usd.times(source.sign)));
  const trackedNet = sum(documentSources.filter(source => source.active && !source.excluded).map(source => source.usd.times(source.sign)));
  const netFor = (items: Voucher[]) => sum(items.flatMap(voucher => voucher.entries.map(entry => entry.amount.eq(0) ? new Prisma.Decimal(0) : entry.amount.gt(0) ? voucher.baseUsd : voucher.baseUsd.negated())));
  const external = inPeriodVouchers.filter(voucher => ['RECEIPT', 'PAYMENT', 'REVERSAL'].includes(voucher.type));
  const knownTypes = ['CUSTOMER_PAYMENT', 'SUPPLIER_PAYMENT', 'CHEQUE_OUT', 'CUSTOMER_REFUND', 'RETURN_REVERSAL'];
  const sourcePeriod = netFor(external.filter(voucher => knownTypes.includes(voucher.sourceType)));
  const missingReferences = external.filter(voucher => knownTypes.includes(voucher.sourceType) && !sources.some(source => source.sourceType === voucher.sourceType && source.id === voucher.sourceId));
  return { period, usdBasis: 'Saved source and voucher exchange rates / أسعار الصرف المحفوظة', rows,
    trackedSourceCount: rows.filter(row => row.inDocumentPeriod && !row.excludedReason).length,
    excludedSourceCount: rows.filter(row => row.inDocumentPeriod && row.excludedReason).length,
    unmatchedCount: rows.filter(row => row.matched === false).length + missingReferences.length,
    documentNetUsd: documentNet.toFixed(2), trackedDocumentNetUsd: trackedNet.toFixed(2), excludedDocumentNetUsd: documentNet.minus(trackedNet).toFixed(2),
    treasurySourcePeriodNetUsd: sourcePeriod.toFixed(2), timingDifferenceUsd: sourcePeriod.minus(trackedNet).toFixed(2),
    treasuryExternalPeriodNetUsd: netFor(external).toFixed(2), otherReceiptsAndPaymentsUsd: netFor(external.filter(voucher => !knownTypes.includes(voucher.sourceType))).toFixed(2),
    openingNetUsd: netFor(inPeriodVouchers.filter(voucher => voucher.type === 'OPENING')).toFixed(2), adjustmentNetUsd: netFor(inPeriodVouchers.filter(voucher => voucher.type === 'ADJUSTMENT')).toFixed(2),
    postingDateDifferences: rows.filter(row => row.postingDates.some(date => date !== row.businessDate)), missingSourceReferences: missingReferences.map(voucher => ({ voucherId: voucher.id, number: voucher.number, sourceType: voucher.sourceType, sourceId: voucher.sourceId })),
    explanation: 'Historical/import sources are listed as excluded. Reversals and closed-date corrections are shown on their actual treasury posting dates. Transfers net to zero; openings, adjustments and other receipts are separate.' };
}

export async function treasuryHistory(tx: TreasuryTx, userId: string, scope: BranchScope, period: TreasuryPeriod, kind: 'shortages' | 'closes') {
  const context = await treasuryReadContext(tx, userId, scope);
  if (kind === 'closes') return tx.treasuryDailyClose.findMany({ where: { box: context.where, businessDate: range(period) }, include: { box: { select: { name: true, kind: true } }, closedBy: { select: { fullName: true } } }, orderBy: { businessDate: 'desc' } });
  if (context.actor.role !== 'ADMIN') throw new AuthorizationError('Only administrators may view staff shortages');
  range(period);
  const next = businessDateToPrisma(period.to); next.setUTCDate(next.getUTCDate() + 1);
  return tx.staffShortage.findMany({ where: { branchId: { in: context.branchIds }, createdAt: { gte: businessDateStartInstant(period.from), lt: businessDateStartInstant(prismaDateToBusinessDate(next)) } },
    include: { writeOff: true, user: { select: { fullName: true, username: true } }, branch: { select: { name: true } } }, orderBy: { createdAt: 'desc' } });
}
