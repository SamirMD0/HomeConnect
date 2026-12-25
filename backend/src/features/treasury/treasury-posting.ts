import { createHash } from 'node:crypto';
import { Currency, Prisma, type CashBox, type TreasuryVoucherStatus, type TreasuryVoucherType } from '@prisma/client';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors';
import { businessDateToPrisma, parseBusinessDate, prismaDateToBusinessDate } from '../financial/domain/business-date';
import { treasuryAmount, treasuryBaseUsd, voucherAmount, type TreasuryMoneyInput } from './treasury-money';
import { CUSTODY_CASH_MESSAGE, STAFF_CASH_MESSAGE, treasuryConcurrent, type TreasuryTx } from './treasury-policy';

export interface TreasurySource {
  sourceType: string;
  sourceId: string;
  sourceRevision?: number;
}

export interface TreasuryMovement extends TreasurySource {
  userId: string;
  branchId: string;
  businessDate: string;
  amount: TreasuryMoneyInput;
  currency: Currency;
  exchangeRate: TreasuryMoneyInput;
  baseUsd?: TreasuryMoneyInput;
  reason?: string;
  details?: Prisma.InputJsonValue;
}

export interface TreasuryPosting extends TreasuryMovement {
  type: TreasuryVoucherType;
  status?: Extract<TreasuryVoucherStatus, 'POSTED' | 'PENDING'>;
  sourceDirection: 'IN' | 'OUT' | 'TRANSFER' | 'REVERSAL' | 'IN_REVERSAL' | 'OUT_REVERSAL';
  fromBoxId?: string | null;
  toBoxId?: string | null;
  reversesVoucherId?: string;
  fingerprint?: string;
  requireCashOnHand?: boolean;
  cashFailureMessage?: string;
  /** Used instead of cashFailureMessage when the box paying out is a custody box. */
  custodyCashMessage?: string;
}

export const treasuryFingerprint = (values: unknown) => createHash('sha256').update(JSON.stringify(values)).digest('hex');

export function sourceKey(input: TreasurySource, direction: string) {
  return { sourceType_sourceId_sourceRevision_sourceDirection: {
    sourceType: input.sourceType, sourceId: input.sourceId, sourceRevision: input.sourceRevision ?? 0, sourceDirection: direction,
  } };
}

export async function replayVoucher(tx: TreasuryTx, input: TreasurySource, direction: string, fingerprint: string) {
  const previous = await tx.treasuryVoucher.findUnique({ where: sourceKey(input, direction) });
  if (previous && previous.sourceFingerprint !== fingerprint) throw new AppError('This money source was already used for a different voucher', 409, 'IDEMPOTENCY_CONFLICT');
  return previous;
}

export function movementFingerprint(input: TreasuryMovement, extra: unknown) {
  const baseUsd = treasuryBaseUsd(input.amount, input.currency, input.exchangeRate);
  if (input.baseUsd !== undefined && !baseUsd.eq(treasuryAmount(input.baseUsd, Currency.USD))) throw new ValidationError('Treasury USD value does not match its source snapshot');
  return treasuryFingerprint({ source: [input.sourceType, input.sourceId, input.sourceRevision ?? 0], userId: input.userId,
    branchId: input.branchId, date: parseBusinessDate(input.businessDate), currency: input.currency,
    amount: treasuryAmount(input.amount, input.currency).toFixed(2), rate: new Prisma.Decimal(input.exchangeRate).toFixed(6),
    baseUsd: baseUsd.toFixed(2), reason: input.reason?.trim() || null, extra });
}

export async function reservedCash(tx: TreasuryTx, boxId: string) {
  return (await tx.treasuryVoucher.aggregate({ where: { fromBoxId: boxId, status: 'PENDING' }, _sum: { amount: true } }))._sum.amount ?? new Prisma.Decimal(0);
}

export async function activeBox(tx: TreasuryTx, id: string, branchId: string, currency: Currency) {
  const box = await tx.cashBox.findFirst({ where: { id, branchId, currency, isActive: true } });
  if (!box) throw new NotFoundError('Active cash box in this branch and currency not found');
  return box;
}

export const boxClosedOn = (box: Pick<CashBox, 'closedThrough'>, date: string) => Boolean(box.closedThrough && date <= prismaDateToBusinessDate(box.closedThrough));

export function assertBoxDate(box: CashBox, date: string) {
  if (boxClosedOn(box, date)) {
    throw new AppError('This box is closed for that date. Post the correction on the current date / الصندوق مقفل لهذا التاريخ. سجّل التصحيح بتاريخ اليوم', 409, 'TREASURY_DATE_CLOSED');
  }
}

export async function moveBox(tx: TreasuryTx, box: CashBox, delta: Prisma.Decimal, date: string, forceCash: boolean, reserve = false, cashFailureMessage?: string, custodyCashMessage?: string) {
  assertBoxDate(box, date);
  const reserved = await reservedCash(tx, box.id);
  const available = box.balance.minus(reserved);
  const bankOverdraft = box.kind === 'BANK' && box.allowNegative;
  const outgoing = delta.isNegative() || reserve;
  const deduction = reserve ? delta.abs() : delta.negated();
  // Review fix: money can leave a personal custody box only if it is really there, whatever the source.
  // When only pending handover money is in the way, the reserved-cash refusal below explains it better.
  const custody = box.kind === 'CUSTODY' && !(reserved.gt(0) && box.balance.gte(deduction));
  if (outgoing && (forceCash || custody) && !bankOverdraft && available.lt(deduction)) {
    throw new ValidationError((custody ? custodyCashMessage : undefined) ?? cashFailureMessage ?? (forceCash ? STAFF_CASH_MESSAGE : CUSTODY_CASH_MESSAGE));
  }
  if (outgoing && reserved.gt(0) && available.lt(deduction)) throw new ValidationError('Pending handover money is reserved and cannot be spent / مبلغ التسليم المعلّق محجوز ولا يمكن صرفه');
  const next = reserve ? box.balance : treasuryAmount(box.balance.plus(delta), box.currency);
  if (!reserve && box.openedAt && !bankOverdraft && next.lt(0)) throw new ValidationError('This counted box cannot go below zero / لا يمكن أن يصبح رصيد الصندوق المعدود سالبًا');
  const changed = await tx.cashBox.updateMany({ where: { id: box.id, version: box.version, balance: box.balance }, data: { balance: next, version: { increment: 1 } } });
  if (changed.count !== 1) throw treasuryConcurrent();
}

/** Internal posting primitive. Callers authorize the actor and source operation first. */
export async function postTreasuryVoucher(tx: TreasuryTx, input: TreasuryPosting) {
  const amount = voucherAmount(input.type, input.amount, input.currency);
  const baseUsd = treasuryBaseUsd(amount, input.currency, input.exchangeRate);
  if (input.baseUsd !== undefined && !baseUsd.eq(treasuryAmount(input.baseUsd, Currency.USD))) throw new ValidationError('Treasury USD value does not match its source snapshot');
  const date = parseBusinessDate(input.businessDate);
  const fingerprint = input.fingerprint ?? movementFingerprint(input, { type: input.type, from: input.fromBoxId ?? null, to: input.toBoxId ?? null, status: input.status ?? 'POSTED' });
  const replay = await replayVoucher(tx, input, input.sourceDirection, fingerprint);
  if (replay) return replay;
  if (!input.fromBoxId && !input.toBoxId) throw new ValidationError('Choose a cash box');
  if (input.fromBoxId && input.fromBoxId === input.toBoxId) throw new ValidationError('Choose two different boxes');
  const from = input.fromBoxId ? await activeBox(tx, input.fromBoxId, input.branchId, input.currency) : null;
  const to = input.toBoxId ? await activeBox(tx, input.toBoxId, input.branchId, input.currency) : null;
  if ([from, to].some(box => box?.kind === 'CHEQUE_WALLET') && !['CUSTOMER_PAYMENT', 'CHEQUE_DEPOSIT'].includes(input.sourceType)) {
    throw new ValidationError('Use cheque register actions to move money in a cheque wallet');
  }
  for (const box of [from, to]) if (box) assertBoxDate(box, date);
  const prefix = ({ RECEIPT: 'RV', PAYMENT: 'PV', TRANSFER: 'TV', OPENING: 'AV', ADJUSTMENT: 'AV', REVERSAL: 'XV' } as const)[input.type];
  const year = Number(date.slice(0, 4));
  const counter = await tx.treasurySequence.upsert({ where: { branchId_year_prefix: { branchId: input.branchId, year, prefix } },
    create: { branchId: input.branchId, year, prefix, lastNumber: 1 }, update: { lastNumber: { increment: 1 } } });
  const pending = input.status === 'PENDING';
  const changes = [{ box: from, delta: amount.negated() }, { box: to, delta: amount }].filter((row): row is { box: CashBox; delta: Prisma.Decimal } => row.box !== null).sort((a, b) => a.box.id.localeCompare(b.box.id));
  for (const { box, delta } of changes) {
    if (pending && box.id !== from?.id) continue;
    await moveBox(tx, box, delta, date, Boolean(input.requireCashOnHand) || pending, pending,
      input.cashFailureMessage ?? (pending ? 'You do not hold enough spendable cash for this handover / لا تحمل مبلغًا متاحًا كافيًا لهذا التسليم' : undefined),
      input.custodyCashMessage);
  }
  const voucher = await tx.treasuryVoucher.create({ data: { branchId: input.branchId,
    number: `${prefix}-${year}-${String(counter.lastNumber).padStart(6, '0')}`, year, sequence: counter.lastNumber,
    type: input.type, status: input.status ?? 'POSTED', businessDate: businessDateToPrisma(date), amount, currency: input.currency,
    exchangeRate: new Prisma.Decimal(input.exchangeRate), baseUsd, fromBoxId: from?.id ?? null, toBoxId: to?.id ?? null,
    sourceType: input.sourceType, sourceId: input.sourceId, sourceRevision: input.sourceRevision ?? 0, sourceDirection: input.sourceDirection,
    sourceFingerprint: fingerprint, reversesVoucherId: input.reversesVoucherId ?? null,
    reason: input.reason?.trim() || null, details: input.details, createdById: input.userId,
  } });
  if (!pending) await tx.treasuryEntry.createMany({ data: changes.map(({ box, delta }) => ({ branchId: input.branchId, currency: input.currency, businessDate: voucher.businessDate, voucherId: voucher.id, boxId: box.id, amount: delta })) });
  return voucher;
}
