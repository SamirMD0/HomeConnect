import { FinancialCorrectionSourceScreen, SupplierAuditAction, SupplierAuditRecordType, type ChequeStatus, type Payment, type Prisma, type SupplierTransaction } from '@prisma/client';
import { AUTO_NOTE, noteOr } from '../../lib/automatic-notes';
import { AppError, AuthorizationError, NotFoundError, ValidationError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { businessDateToPrisma, parseBusinessDate, prismaDateToBusinessDate, todayInBusinessTimezone } from '../financial/domain/business-date';
import { PaymentsService } from '../financial/payments/payments.service';
import { chequeIdentity, parseChequeDetails, type ChequeDetails } from './cheque-validation';
import { treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryTx } from './treasury-policy';
import { treasuryReadContext } from './treasury-reads';
import { TreasuryService } from './treasury.service';
import { pageAnswer, pageWindow, type PageQuery } from './treasury-page';
import { recordExpense } from './expenses';
import { activeBox } from './treasury-posting';
import { ExchangeRatesService } from '../financial/exchange-rates/exchange-rates.service';
import { writeSupplierAudit } from '../suppliers/audit/supplier-audit';

export async function recordWrittenCheque(tx: TreasuryTx, payment: SupplierTransaction, value: ChequeDetails | undefined, bankBoxId?: string, userId = payment.createdById) {
  const actor = await treasuryActor(tx, userId, payment.branchId);
  await treasuryAdmin(tx, actor.id, 'ISSUE_SUPPLIER_CHEQUE', payment.id);
  const details = parseChequeDetails(value);
  const previous = await tx.cheque.findUnique({ where: { supplierTransactionId: payment.id } });
  if (previous) {
    if (previous.number !== details.number || previous.bankName !== details.bankName || previous.partyName !== details.partyName
      || prismaDateToBusinessDate(previous.issueDate) !== details.issueDate || prismaDateToBusinessDate(previous.dueDate) !== details.dueDate
      || previous.duplicateReason !== (details.duplicateReason?.trim() || null) || !previous.amount.eq(payment.amount) || previous.currency !== payment.currency
      || (previous.status === 'ISSUED' && previous.bankBoxId !== (bankBoxId ?? null))) throw new AppError('This supplier payment has different cheque details', 409, 'IDEMPOTENCY_CONFLICT');
    return previous;
  }
  if (payment.status !== 'ACTIVE') throw new ValidationError('Only an active supplier payment can issue a cheque');
  if (bankBoxId) {
    const bank = await activeBox(tx, bankBoxId, payment.branchId, payment.currency);
    if (bank.kind !== 'BANK') throw new ValidationError('Choose a bank box for the written cheque');
  }
  const duplicateKey = await duplicateReason(tx, payment.branchId, 'OUT', details);
  return tx.cheque.create({ data: { ...details, branchId: payment.branchId, direction: 'OUT', status: 'ISSUED',
    issueDate: businessDateToPrisma(details.issueDate), dueDate: businessDateToPrisma(details.dueDate), duplicateReason: details.duplicateReason?.trim() || null,
    duplicateKey, amount: payment.amount, currency: payment.currency, supplierId: payment.supplierId, supplierTransactionId: payment.id,
    bankBoxId: bankBoxId ?? null, createdById: actor.id,
    history: { create: { toStatus: 'ISSUED', businessDate: payment.transactionDate, changedById: actor.id } } } });
}

export interface OutgoingChequeDecision { branchId: string; userId: string; chequeId: string; businessDate: string; action: 'CLEAR' | 'BOUNCE' | 'CANCEL'; bankBoxId?: string; reason?: string }
export async function decideOutgoingCheque(tx: TreasuryTx, input: OutgoingChequeDecision) {
  const actor = await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, actor.id, 'DECIDE_OUTGOING_CHEQUE', input.chequeId);
  const cheque = await tx.cheque.findFirst({ where: { id: input.chequeId, branchId: input.branchId, direction: 'OUT' }, include: { supplierTransaction: true } });
  if (!cheque?.supplierTransaction) throw new NotFoundError('Written cheque not found');
  const source = cheque.supplierTransaction;
  if (cheque.status !== 'ISSUED' || source.status !== 'ACTIVE') throw new AppError('Only an issued cheque can be cleared, bounced or cancelled', 409, 'CHEQUE_STATE_CONFLICT');
  if (source.type !== 'SUPPLIER_PAYMENT' || source.paymentMethod !== 'CHEQUE' || source.branchId !== cheque.branchId || source.supplierId !== cheque.supplierId
    || source.currency !== cheque.currency || !source.amount.eq(cheque.amount)) throw new ValidationError('The cheque does not match its supplier payment; review treasury checks');
  const reason = input.action === 'CLEAR' ? input.reason?.trim() : noteOr(input.reason, input.action === 'BOUNCE' ? AUTO_NOTE.chequeBounced : AUTO_NOTE.chequeCancelled);
  const date = parseBusinessDate(input.businessDate);
  await chequeActionDate(tx, cheque.id, date);
  const status = input.action === 'CLEAR' ? 'CLEARED' : input.action === 'BOUNCE' ? 'BOUNCED' : 'CANCELLED';
  const changed = await tx.cheque.updateMany({ where: { id: cheque.id, status: 'ISSUED', version: cheque.version }, data: { status, version: { increment: 1 } } });
  if (changed.count !== 1) throw treasuryConcurrent();
  const data: Prisma.ChequeUncheckedUpdateInput = {};
  if (input.action === 'CLEAR') {
    if (!input.bankBoxId) throw new ValidationError('Choose the bank box from which the cheque cleared');
    const bank = await activeBox(tx, input.bankBoxId, input.branchId, cheque.currency);
    if (bank.kind !== 'BANK') throw new ValidationError('A written cheque clears from a bank box');
    const exchangeRate = await ExchangeRatesService.snapshotFor(cheque.currency, businessDateToPrisma(date), tx);
    const voucher = await TreasuryService.pay(tx, { branchId: input.branchId, userId: actor.id, sourceType: 'CHEQUE_OUT', sourceId: cheque.id,
      amount: cheque.amount, currency: cheque.currency, exchangeRate, businessDate: date, method: 'BANK_TRANSFER', boxId: bank.id,
      reason: reason || `Cheque ${cheque.number} cleared` });
    data.bankBoxId = bank.id; data.clearingVoucherId = voucher.id;
  } else {
    const removed = await tx.supplierTransaction.updateMany({ where: { id: source.id, status: 'ACTIVE', treasuryRevision: source.treasuryRevision }, data: {
      status: 'REMOVED', removedAt: new Date(), removedById: actor.id, removedReason: reason!, updatedById: actor.id, treasuryRevision: { increment: 1 },
    } });
    if (removed.count !== 1) throw treasuryConcurrent();
    await writeSupplierAudit({ recordType: SupplierAuditRecordType.SUPPLIER_TRANSACTION, recordId: source.id, supplierId: source.supplierId,
      supplierTransactionId: source.id, action: SupplierAuditAction.REMOVE, changedById: actor.id, changedByName: actor.fullName, changedByUsername: actor.username,
      reason: reason!, beforeValues: { status: 'ACTIVE', chequeStatus: 'ISSUED' }, afterValues: { status: 'REMOVED', chequeStatus: status } }, tx);
  }
  await tx.chequeStatusChange.create({ data: { chequeId: cheque.id, fromStatus: 'ISSUED', toStatus: status,
    businessDate: businessDateToPrisma(date), reason: reason || null, changedById: actor.id } });
  return tx.cheque.update({ where: { id: cheque.id }, data });
}

async function duplicateReason(tx: TreasuryTx, branchId: string, direction: 'IN' | 'OUT', details: ChequeDetails) {
  const duplicateKey = chequeIdentity(details);
  const duplicate = await tx.cheque.findFirst({ where: { branchId, direction, duplicateKey }, select: { id: true } });
  if (duplicate && !details.duplicateReason?.trim()) throw new AppError('This cheque number and bank already exist in this branch. To record it anyway, tick the box for a repeated cheque number. / رقم الشيك والمصرف مسجّلان في هذا الفرع. لتسجيله رغم ذلك ضع علامة في المربع.', 409, 'CHEQUE_DUPLICATE_REASON_REQUIRED');
  return duplicateKey;
}

export async function recordReceivedCheque(tx: TreasuryTx, payment: Payment, value: ChequeDetails | undefined,
  options: { boxId?: string; enforceStaffDate?: boolean; correctingUserId?: string } = {}) {
  await treasuryActor(tx, options.correctingUserId ?? payment.createdById, payment.branchId);
  const details = parseChequeDetails(value);
  const previous = await tx.cheque.findUnique({ where: { paymentId: payment.id } });
  if (previous) {
    if (previous.number !== details.number || previous.bankName !== details.bankName || previous.partyName !== details.partyName
      || prismaDateToBusinessDate(previous.issueDate) !== details.issueDate || prismaDateToBusinessDate(previous.dueDate) !== details.dueDate
      || previous.duplicateReason !== (details.duplicateReason?.trim() || null)) throw new AppError('This payment has different cheque details', 409, 'IDEMPOTENCY_CONFLICT');
    return tx.treasuryVoucher.findFirstOrThrow({ where: { sourceType: 'CUSTOMER_PAYMENT', sourceId: payment.id, sourceRevision: payment.treasuryRevision, type: 'RECEIPT' } });
  }
  const duplicateKey = await duplicateReason(tx, payment.branchId, 'IN', details);
  const wallet = await TreasuryService.chequeWallet(tx, payment.branchId, payment.currency, payment.createdById);
  const voucher = await TreasuryService.receiveChequePayment(tx, payment, wallet.id, details, options);
  await tx.cheque.create({ data: { branchId: payment.branchId, direction: 'IN', status: 'ON_HAND', ...details,
    issueDate: businessDateToPrisma(details.issueDate), dueDate: businessDateToPrisma(details.dueDate), duplicateReason: details.duplicateReason?.trim() || null,
    duplicateKey, amount: payment.totalAmount, currency: payment.currency, customerId: payment.customerId, paymentId: payment.id,
    walletBoxId: wallet.id, createdById: payment.createdById, history: { create: { toStatus: 'ON_HAND', businessDate: payment.paymentDate, changedById: payment.createdById } } } });
  return voucher;
}

export interface IncomingChequeDecision {
  branchId: string; userId: string; chequeId: string; businessDate: string; action: 'DEPOSIT' | 'CLEAR' | 'BOUNCE' | 'RETURN';
  bankBoxId?: string; reason?: string; bankFee?: { amount: string; boxId: string; note?: string };
}

export async function decideCheque(tx: TreasuryTx, input: Omit<IncomingChequeDecision, 'action'> & { action: IncomingChequeDecision['action'] | 'CANCEL' }) {
  const actor = await treasuryActor(tx, input.userId, input.branchId);
  if (actor.role !== 'ADMIN') throw new AuthorizationError('Only administrators may decide cheques');
  const cheque = await tx.cheque.findFirst({ where: { id: input.chequeId, branchId: input.branchId }, select: { direction: true } });
  if (!cheque) throw new NotFoundError('Cheque not found');
  if (cheque.direction === 'IN') {
    if (input.action === 'CANCEL') throw new ValidationError('Return a received cheque to its customer');
    return decideIncomingCheque(tx, { ...input, action: input.action });
  }
  if (input.action === 'DEPOSIT' || input.action === 'RETURN') throw new ValidationError('This action is only available for received cheques');
  if (input.bankFee) throw new ValidationError('Record a written-cheque bank fee as a separate expense');
  return decideOutgoingCheque(tx, { ...input, action: input.action });
}

export async function decideIncomingCheque(tx: TreasuryTx, input: IncomingChequeDecision) {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, 'DECIDE_INCOMING_CHEQUE', input.chequeId);
  const cheque = await tx.cheque.findFirst({ where: { id: input.chequeId, branchId: input.branchId, direction: 'IN' }, include: { payment: true } });
  if (!cheque?.payment || !cheque.walletBoxId) throw new NotFoundError('Received cheque not found');
  const date = parseBusinessDate(input.businessDate);
  await chequeActionDate(tx, cheque.id, date);
  const allowed = input.action === 'DEPOSIT' || input.action === 'RETURN' ? cheque.status === 'ON_HAND'
    : input.action === 'CLEAR' ? cheque.status === 'DEPOSITED' : ['ON_HAND', 'DEPOSITED'].includes(cheque.status);
  if (!allowed) throw new AppError('This action is not available for the cheque status', 409, 'CHEQUE_STATE_CONFLICT');
  const reason = input.action === 'BOUNCE' ? noteOr(input.reason, AUTO_NOTE.chequeBounced)
    : input.action === 'RETURN' ? noteOr(input.reason, AUTO_NOTE.chequeReturned) : input.reason?.trim();
  if (input.bankFee && input.action !== 'BOUNCE') throw new ValidationError('A bank fee is only recorded for a bounced cheque');
  const target: ChequeStatus = ({ DEPOSIT: 'DEPOSITED', CLEAR: 'CLEARED', BOUNCE: 'BOUNCED', RETURN: 'RETURNED_TO_CUSTOMER' } as const)[input.action];
  const changed = await tx.cheque.updateMany({ where: { id: cheque.id, version: cheque.version, status: cheque.status }, data: { status: target, version: { increment: 1 } } });
  if (changed.count !== 1) throw treasuryConcurrent();
  const data: Prisma.ChequeUncheckedUpdateInput = {};
  if (input.action === 'DEPOSIT') {
    if (!input.bankBoxId) throw new ValidationError('Choose the bank box for this deposit');
    const voucher = await TreasuryService.depositReceivedCheque(tx, { userId: input.userId, branchId: input.branchId, chequeId: cheque.id,
      walletBoxId: cheque.walletBoxId, bankBoxId: input.bankBoxId, amount: cheque.amount, currency: cheque.currency,
      exchangeRate: cheque.payment.exchangeRate, businessDate: date });
    data.bankBoxId = input.bankBoxId; data.depositVoucherId = voucher.id;
  } else if (input.action === 'CLEAR') {
    if (!cheque.depositVoucherId) throw new ValidationError('The cheque deposit voucher is missing');
    const voucher = await TreasuryService.decideChequeDeposit(tx, { ...input, voucherId: cheque.depositVoucherId, decision: 'CONFIRM' });
    data.clearingVoucherId = voucher.id;
  } else {
    if (cheque.depositVoucherId) await TreasuryService.decideChequeDeposit(tx, { ...input, voucherId: cheque.depositVoucherId, decision: 'REJECT', reason });
    await PaymentsService.voidPayment(cheque.payment.id, { reason: reason!, sourceScreen: FinancialCorrectionSourceScreen.API },
      { userId: input.userId, role: 'ADMIN' }, { mode: 'single', branchIds: [input.branchId] }, { tx, chequeId: cheque.id });
    if (input.bankFee) {
      const category = await tx.expenseCategory.findUniqueOrThrow({ where: { seedKey: 'bank_fees' } });
      const fee = await recordExpense(tx, { branchId: input.branchId, userId: input.userId, categoryId: category.id, boxId: input.bankFee.boxId,
        amount: input.bankFee.amount, currency: cheque.currency, businessDate: date, note: noteOr(input.bankFee.note, `Bank fee for cheque ${cheque.number}: ${reason}`),
        requestId: cheque.id });
      data.bankFeeExpenseId = fee.id;
    }
  }
  await tx.chequeStatusChange.create({ data: { chequeId: cheque.id, fromStatus: cheque.status, toStatus: target,
    businessDate: businessDateToPrisma(date), reason: reason || null, changedById: input.userId } });
  return tx.cheque.update({ where: { id: cheque.id }, data });
}

type ChequeListQuery = { id?: string; direction?: 'IN' | 'OUT'; status?: ChequeStatus; view?: 'DUE_WEEK' | 'OVERDUE' | 'UNDEPOSITED' };
const listInclude = { branch: { select: { name: true } }, customer: { select: { name: true } }, supplier: { select: { name: true } },
  history: { include: { changedBy: { select: { fullName: true } } }, orderBy: { changedAt: 'asc' } },
  photos: { select: { side: true }, orderBy: { side: 'asc' } } } satisfies Prisma.ChequeInclude;
const listOrder: Prisma.ChequeOrderByWithRelationInput[] = [{ dueDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];

async function listWhere(tx: TreasuryTx, userId: string, scope: BranchScope, query: ChequeListQuery): Promise<Prisma.ChequeWhereInput> {
  const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
  if (actor.role !== 'ADMIN') throw new AuthorizationError('Only administrators may view the cheque register');
  const today = todayInBusinessTimezone(), end = businessDateToPrisma(today); end.setUTCDate(end.getUTCDate() + 7);
  const active: ChequeStatus[] = ['ON_HAND', 'DEPOSITED', 'ISSUED'];
  // Each choice is its own condition, so a view narrows the tab instead of replacing it.
  return { branchId: { in: branchIds }, ...(query.id ? { id: query.id } : {}), AND: [
    query.direction ? { direction: query.direction } : {},
    query.status ? { status: query.status } : {},
    query.view === 'UNDEPOSITED' ? { direction: 'IN', status: 'ON_HAND' } : {},
    query.view === 'DUE_WEEK' ? { status: { in: active }, dueDate: { gte: businessDateToPrisma(today), lte: end } } : {},
    query.view === 'OVERDUE' ? { status: { in: active }, dueDate: { lt: businessDateToPrisma(today) } } : {},
  ] };
}

export async function listCheques(tx: TreasuryTx, userId: string, scope: BranchScope, query: ChequeListQuery = {}) {
  return tx.cheque.findMany({ where: await listWhere(tx, userId, scope, query), include: listInclude, orderBy: listOrder });
}

/** A line of the register: only the columns the list shows. */
const rowSelect = { id: true, direction: true, status: true, number: true, bankName: true, partyName: true, dueDate: true, amount: true, currency: true,
  customer: { select: { name: true } }, supplier: { select: { name: true } } } satisfies Prisma.ChequeSelect;

export async function pageCheques(tx: TreasuryTx, userId: string, scope: BranchScope, query: ChequeListQuery & PageQuery) {
  const where = await listWhere(tx, userId, scope, query);
  const rows = await tx.cheque.findMany({ where, select: rowSelect, orderBy: listOrder, ...pageWindow(query) });
  return pageAnswer(rows, await tx.cheque.count({ where }), query);
}

/** One cheque and, while a received one is open, what its bounce or return would take back. */
export async function readCheque(tx: TreasuryTx, userId: string, scope: BranchScope, id: string) {
  const [cheque] = await listCheques(tx, userId, scope, { id });
  if (!cheque) throw new NotFoundError('Cheque not found');
  if (cheque.direction !== 'IN' || !cheque.paymentId || !['ON_HAND', 'DEPOSITED'].includes(cheque.status)) return { ...cheque, undo: null };
  const pays = { debt: { select: { description: true, currency: true } }, installment: { select: { installmentPlan: { select: { description: true, currency: true } } } } } as const;
  const payment = await tx.payment.findUniqueOrThrow({ where: { id: cheque.paymentId }, select: {
    allocations: { where: { voidedAt: null }, select: { amount: true, ...pays } },
    advance: { select: { amountReceived: true, currency: true,
      applications: { where: { voidedAt: null }, select: { amount: true, currency: true, ...pays, salesOrder: { select: { orderNumber: true } } } } } } } });
  // Several installments of one plan are one line.
  const owed = new Map<string, { label: string; amount: Prisma.Decimal; currency: string }>();
  const undone = [
    ...payment.allocations.map(row => ({ ...row, currency: cheque.currency, order: undefined })),
    ...(payment.advance?.applications ?? []).map(row => ({ ...row, order: row.salesOrder?.orderNumber })),
  ];
  for (const row of undone) {
    const target = row.debt ?? row.installment?.installmentPlan;
    const label = target?.description ?? row.order ?? '', currency = target?.currency ?? row.currency;
    const key = `${currency}\n${label}`, before = owed.get(key);
    owed.set(key, { label, currency, amount: before ? before.amount.plus(row.amount) : row.amount });
  }
  return { ...cheque, undo: { owed: [...owed.values()].map(row => ({ ...row, amount: row.amount.toFixed(2) })),
    deposit: payment.advance ? { amount: payment.advance.amountReceived.toFixed(2), currency: payment.advance.currency } : null } };
}

async function chequeActionDate(tx: TreasuryTx, chequeId: string, date: string) {
  const history = await tx.chequeStatusChange.aggregate({ where: { chequeId }, _max: { businessDate: true } });
  if (history._max.businessDate && date < prismaDateToBusinessDate(history._max.businessDate)) throw new ValidationError('A cheque action cannot be dated before its previous action / لا يمكن تأريخ حركة الشيك قبل حركته السابقة');
}
