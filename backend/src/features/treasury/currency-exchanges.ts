import { Currency, Prisma } from '@prisma/client';
import { AUTO_NOTE, noteOr } from '../../lib/automatic-notes';
import { AppError, AuthorizationError, NotFoundError, ValidationError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { businessDateToPrisma, parseBusinessDate } from '../financial/domain/business-date';
import { ExchangeRatesService } from '../financial/exchange-rates/exchange-rates.service';
import { treasuryAmount, treasuryBaseUsd } from './treasury-money';
import { BOX_CASH_MESSAGE, treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryTx } from './treasury-policy';
import { assertBoxDate, treasuryFingerprint } from './treasury-posting';
import { treasuryReadContext } from './treasury-reads';
import { TreasuryService } from './treasury.service';
import { pageAnswer, pageWindow, type PageQuery } from './treasury-page';

export interface CurrencyExchangeCommand {
  branchId: string; userId: string; fromBoxId: string; toBoxId: string; fromAmount: string; toAmount: string;
  businessDate: string; rateUsed?: string; reason?: string | null; requestId: string;
}

export async function recordCurrencyExchange(tx: TreasuryTx, input: CurrencyExchangeCommand) {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, 'RECORD_CURRENCY_EXCHANGE');
  const boxes = await tx.cashBox.findMany({ where: { id: { in: [input.fromBoxId, input.toBoxId] }, branchId: input.branchId } });
  const from = boxes.find(box => box.id === input.fromBoxId), to = boxes.find(box => box.id === input.toBoxId);
  if (!from || !to) throw new NotFoundError('Exchange boxes in this branch not found');
  if (from.id === to.id || from.currency === to.currency) throw new ValidationError('Choose two boxes in different currencies');
  if (from.kind === 'CHEQUE_WALLET' || to.kind === 'CHEQUE_WALLET') throw new ValidationError('Cheque wallets move only through cheque register actions');
  const date = parseBusinessDate(input.businessDate), reason = noteOr(input.reason, AUTO_NOTE.exchangeRecorded);
  const fromAmount = treasuryAmount(input.fromAmount, from.currency), toAmount = treasuryAmount(input.toAmount, to.currency);
  if (fromAmount.lte(0) || toAmount.lte(0)) throw new ValidationError('Both exchange amounts must be positive');
  const actualRate = (from.currency === 'USD' ? toAmount.div(fromAmount) : fromAmount.div(toAmount)).toDecimalPlaces(6, Prisma.Decimal.ROUND_HALF_UP);
  const rateUsed = input.rateUsed === undefined ? actualRate : new Prisma.Decimal(input.rateUsed);
  treasuryBaseUsd('1', Currency.LBP, rateUsed);
  const reproducedLbp = (from.currency === 'USD' ? fromAmount : toAmount).times(rateUsed).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);
  if (!reproducedLbp.eq(from.currency === 'LBP' ? fromAmount : toAmount)) throw new ValidationError('The two amounts must match the actual LBP per USD rate');
  const fingerprint = treasuryFingerprint({ userId: input.userId, branchId: input.branchId, fromBoxId: from.id, toBoxId: to.id,
    fromAmount: fromAmount.toFixed(2), toAmount: toAmount.toFixed(2), rateUsed: rateUsed.toFixed(6), date, reason });
  const previous = await tx.currencyExchange.findUnique({ where: { requestId: input.requestId } });
  if (previous) {
    if (previous.requestFingerprint !== fingerprint) throw new AppError('This exchange request was already used differently', 409, 'IDEMPOTENCY_CONFLICT');
    return previous;
  }
  if (!from.isActive || !to.isActive) throw new ValidationError('Both exchange boxes must be active');
  assertBoxDate(from, date); assertBoxDate(to, date);
  const officialRate = await ExchangeRatesService.snapshotFor(Currency.LBP, businessDateToPrisma(date), tx);
  const fromRate = from.currency === 'USD' ? new Prisma.Decimal(1) : officialRate, toRate = to.currency === 'USD' ? new Prisma.Decimal(1) : officialRate;
  const gainUsd = treasuryBaseUsd(toAmount, to.currency, toRate).minus(treasuryBaseUsd(fromAmount, from.currency, fromRate));
  const exchange = await tx.currencyExchange.create({ data: { branchId: input.branchId, businessDate: businessDateToPrisma(date),
    fromBoxId: from.id, toBoxId: to.id, fromAmount, toAmount, fromCurrency: from.currency, toCurrency: to.currency,
    rateUsed, officialRate, gainUsd, reason, requestId: input.requestId, requestFingerprint: fingerprint, createdById: input.userId } });
  await TreasuryService.pay(tx, { sourceType: 'CURRENCY_EXCHANGE', sourceId: exchange.id, branchId: input.branchId, userId: input.userId,
    amount: fromAmount, currency: from.currency, exchangeRate: fromRate, businessDate: date, boxId: from.id,
    method: from.currency === 'USD' ? 'CASH_USD' : 'CASH_LBP', reason, requireCashOnHand: true, cashFailureMessage: BOX_CASH_MESSAGE });
  await TreasuryService.receive(tx, { sourceType: 'CURRENCY_EXCHANGE', sourceId: exchange.id, branchId: input.branchId, userId: input.userId,
    amount: toAmount, currency: to.currency, exchangeRate: toRate, businessDate: date, boxId: to.id, method: 'OTHER', reason });
  return exchange;
}

export async function reverseCurrencyExchange(tx: TreasuryTx, input: { branchId: string; userId: string; exchangeId: string; reason?: string | null }) {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, 'REVERSE_CURRENCY_EXCHANGE', input.exchangeId);
  const reason = noteOr(input.reason, AUTO_NOTE.exchangeReversed);
  const exchange = await tx.currencyExchange.findFirst({ where: { id: input.exchangeId, branchId: input.branchId } });
  if (!exchange) throw new NotFoundError('Currency exchange not found');
  if (exchange.reversedAt) {
    if (exchange.reversalReason !== reason) throw new AppError('This exchange was reversed with another reason', 409, 'IDEMPOTENCY_CONFLICT');
    return exchange;
  }
  const source = { ...input, reason, sourceType: 'CURRENCY_EXCHANGE', sourceId: exchange.id };
  await TreasuryService.reverseSource(tx, { ...source, originalDirection: 'OUT', reversalDirection: 'OUT_REVERSAL' });
  await TreasuryService.reverseSource(tx, { ...source, originalDirection: 'IN', reversalDirection: 'IN_REVERSAL' });
  const changed = await tx.currencyExchange.updateMany({ where: { id: exchange.id, reversedAt: null }, data: { reversedAt: new Date(), reversedById: input.userId, reversalReason: reason } });
  if (changed.count !== 1) throw treasuryConcurrent();
  return tx.currencyExchange.findUniqueOrThrow({ where: { id: exchange.id } });
}

type ExchangeListQuery = { id?: string; from?: string; to?: string };
const listInclude = { fromBox: { select: { name: true } }, toBox: { select: { name: true } }, createdBy: { select: { fullName: true } } } satisfies Prisma.CurrencyExchangeInclude;
const listOrder: Prisma.CurrencyExchangeOrderByWithRelationInput[] = [{ businessDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }];

async function listWhere(tx: TreasuryTx, userId: string, scope: BranchScope, query: ExchangeListQuery) {
  const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
  if (actor.role !== 'ADMIN') throw new AuthorizationError('Only administrators may view currency exchanges');
  if (query.from && query.to && query.from > query.to) throw new ValidationError('The start date must be on or before the end date');
  const where: Prisma.CurrencyExchangeWhereInput = { branchId: { in: branchIds }, ...(query.id ? { id: query.id } : {}), businessDate: {
    ...(query.from ? { gte: businessDateToPrisma(parseBusinessDate(query.from)) } : {}), ...(query.to ? { lte: businessDateToPrisma(parseBusinessDate(query.to)) } : {}),
  } };
  return { where, branchIds };
}

/** One query for every row's vouchers, matched in memory. */
async function withVouchers<T extends { id: string }>(tx: TreasuryTx, branchIds: string[], exchanges: T[]) {
  const vouchers = await tx.treasuryVoucher.findMany({ where: { branchId: { in: branchIds }, sourceType: 'CURRENCY_EXCHANGE', sourceId: { in: exchanges.map(row => row.id) } },
    select: { id: true, number: true, sourceId: true, sourceDirection: true, type: true, status: true, currency: true, amount: true, businessDate: true } });
  return exchanges.map(exchange => ({ ...exchange, vouchers: vouchers.filter(voucher => voucher.sourceId === exchange.id) }));
}

export async function listCurrencyExchanges(tx: TreasuryTx, userId: string, scope: BranchScope, query: ExchangeListQuery = {}) {
  const { where, branchIds } = await listWhere(tx, userId, scope, query);
  return withVouchers(tx, branchIds, await tx.currencyExchange.findMany({ where, include: listInclude, orderBy: listOrder }));
}

export async function pageCurrencyExchanges(tx: TreasuryTx, userId: string, scope: BranchScope, query: ExchangeListQuery & PageQuery) {
  const { where, branchIds } = await listWhere(tx, userId, scope, query);
  const rows = await withVouchers(tx, branchIds, await tx.currencyExchange.findMany({ where, include: listInclude, orderBy: listOrder, ...pageWindow(query) }));
  return pageAnswer(rows, await tx.currencyExchange.count({ where }), query);
}
