import { summaryNative } from '../domain/supplier-ledger';
import { TreasuryService } from '../../treasury/treasury.service';
import { treasuryAdmin, treasuryActor, treasuryWriteBranch } from '../../treasury/treasury-policy';
import { prisma } from '../../../lib/prisma';
import { writeBranch, type BranchScope } from '../../branches/branch-scope';
import { assertRecordInScope } from '../../branches/parent-branch';
import { Currency, Prisma, SupplierAuditAction, SupplierAuditRecordType, SupplierTransactionStatus } from '@prisma/client';
import { AppError, NotFoundError, ValidationError } from '../../../lib/errors';
import { assertPositiveMoney, moneyToApiString, subtractMoney, sumMoney, toBaseAmount, ZERO_MONEY } from '../../financial/domain/money';
import { businessDateToPrisma, prismaDateToBusinessDate } from '../../financial/domain/business-date';
import { ExchangeRatesService } from '../../financial/exchange-rates/exchange-rates.service';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { writeSupplierAudit } from '../audit/supplier-audit';
import { assertSupplierAdmin } from '../authorization/supplier-policy';
import { resolveSupplierDirection, supplierTransactionSnapshot, changedSnapshot } from '../domain/supplier-domain';
import { SupplierMutationUser, SupplierRequestContext } from '../domain/supplier-types';
import { SuppliersRepository } from '../suppliers/suppliers.repository';
import { SupplierTransactionsRepository, supplierTransactionInclude } from './supplier-transactions.repository';
import { CreateSupplierTransactionInput, SupplierLedgerQueryInput, SupplierTransactionActionInput, SupplierTransactionListQueryInput, UpdateSupplierTransactionInput } from './supplier-transactions.validator';

export class SupplierTransactionsService {
  static async create(supplierId: string, input: CreateSupplierTransactionInput, user: SupplierMutationUser, context: SupplierRequestContext, scope: BranchScope) {
    return runFinancialTransaction((tx) => this.createIn(tx, supplierId, input, user, context, scope)).catch(async error => {
      if (input.idempotencyKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const previous = await prisma.supplierTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: supplierTransactionInclude });
        if (previous) return replaySupplierPayment(previous, supplierId, input, user.userId, scope);
      }
      throw error;
    });
  }

  /** The same entry inside a caller's own transaction (a repair's debit note). */
  static async createIn(tx: Prisma.TransactionClient, supplierId: string, input: CreateSupplierTransactionInput, user: SupplierMutationUser, context: SupplierRequestContext, scope: BranchScope) {
    if (input.type === 'SUPPLIER_PAYMENT') treasuryWriteBranch(scope);
    else writeBranch(scope);
    assertSupplierAdmin(user);
    const currency = input.currency ?? Currency.USD;
    const amount = assertPositiveMoney(input.amount, currency);
    const direction = resolveSupplierDirection(input.type, input.direction);
    const transactionDate = businessDateToPrisma(input.transactionDate);
    if (input.idempotencyKey) {
      const previous = await tx.supplierTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey }, include: supplierTransactionInclude });
      if (previous) return replaySupplierPayment(previous, supplierId, input, user.userId, scope, tx);
    }
    const supplier = await SuppliersRepository.findById(supplierId, tx);
    if (!supplier) throw new NotFoundError('Supplier not found');
    await assertRecordInScope('supplier', supplierId, scope, tx);
    if (input.supplierReceivingId) await assertRecordInScope('receiving', input.supplierReceivingId, scope, tx, 'Receiving document not found / مستند الإدخال غير موجود');
    if (!supplier.isActive) throw new AppError('Archived suppliers cannot receive new transactions', 409, 'SUPPLIER_ARCHIVED');
    await validateReceivingLink(supplierId, input, tx);
    const exchangeRate = await ExchangeRatesService.snapshotFor(currency, transactionDate, tx);
    const transaction = await SupplierTransactionsRepository.create({ ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}), supplierId, supplierReceivingId: input.supplierReceivingId ?? null, type: input.type, direction, paymentMethod: input.paymentMethod ?? null, treasuryBoxId: input.treasuryBoxId, cheque: input.cheque, amount, currency, exchangeRate, baseAmount: toBaseAmount(amount, currency, exchangeRate, Prisma.Decimal.ROUND_HALF_UP), transactionDate, dueDate: input.dueDate ? businessDateToPrisma(input.dueDate) : null, description: input.description, reference: input.reference ?? null, notes: input.notes ?? null, createdById: user.userId }, tx);
    const actor = await loadActor(user.userId, tx);
    await writeSupplierAudit({ recordType: SupplierAuditRecordType.SUPPLIER_TRANSACTION, recordId: transaction.id, supplierId, supplierTransactionId: transaction.id, action: SupplierAuditAction.CREATE, changedById: user.userId, changedByName: actor.fullName, changedByUsername: actor.username, reason: 'Supplier transaction created', beforeValues: {}, afterValues: supplierTransactionSnapshot(transaction), requestId: context.requestId, ipAddress: context.ipAddress }, tx);
    return serializeTransaction(transaction);
  }

  static async get(id: string) { const transaction = await SupplierTransactionsRepository.findById(id); if (!transaction) throw new NotFoundError('Supplier transaction not found'); return serializeTransaction(transaction); }

  static async list(query: SupplierLedgerQueryInput, scope: BranchScope) {
    const result = await SupplierTransactionsRepository.list(query, scope);
    return { items: result.items.map(serializeTransaction), total: result.total, page: query.page, pageSize: query.pageSize };
  }

  static async listForSupplier(supplierId: string, query: SupplierTransactionListQueryInput, scope: BranchScope) {
    if (!(await SuppliersRepository.findById(supplierId))) throw new NotFoundError('Supplier not found');
    const ledgerQuery: SupplierLedgerQueryInput = { ...query, supplierId, type: undefined, direction: undefined, dateFrom: undefined, dateTo: undefined, search: undefined, sortBy: 'transactionDate', sortOrder: 'desc' };
    const result = await SupplierTransactionsRepository.list(ledgerQuery, scope, supplierId);
    return { items: result.items.map(serializeTransaction), total: result.total, page: query.page, pageSize: query.pageSize };
  }

  static async ledger(query: SupplierLedgerQueryInput, scope: BranchScope) {
    const result = await SupplierTransactionsRepository.list(query, scope);
    const [summary, supplierCount] = await Promise.all([summaryForWhere(result.where), SupplierTransactionsRepository.supplierCount(result.where)]);
    return { summary: { ...summary, supplierCount, basis: 'filtered' as const }, items: result.items.map(serializeTransaction), pagination: { page: query.page, pageSize: query.pageSize, total: result.total, totalPages: Math.ceil(result.total / query.pageSize) } };
  }

  static async update(id: string, input: UpdateSupplierTransactionInput, user: SupplierMutationUser, context: SupplierRequestContext, scope?: BranchScope) {
    assertSupplierAdmin(user);
    const fields = Object.keys(input).filter((f) => !['reason','accountPassword','expectedRevision'].includes(f) && input[f as keyof UpdateSupplierTransactionInput] !== undefined);
    if (!fields.length) throw new ValidationError('At least one transaction field is required');
    const expectedRevision = input.expectedRevision ?? (await SupplierTransactionsRepository.findById(id))?.treasuryRevision;
    return runFinancialTransaction(async (tx) => {
      const existing = await requiredTransaction(id, tx);
      if (scope) {
        await assertRecordInScope('supplierTransaction', id, scope, tx);
        if (existing.type === 'SUPPLIER_PAYMENT' || input.type === 'SUPPLIER_PAYMENT') treasuryWriteBranch(scope);
      }
      if (existing.status === SupplierTransactionStatus.REMOVED) throw new AppError('Restore the transaction before editing it', 409, 'SUPPLIER_TRANSACTION_REMOVED');
      if ((input.paymentMethod === 'CHEQUE' && existing.paymentMethod !== 'CHEQUE') || (existing.paymentMethod === 'CHEQUE' && await tx.cheque.findUnique({ where: { supplierTransactionId: id } }))) {
        throw new ValidationError('Use the cheque register to cancel or bounce a written cheque, then record a new supplier payment');
      }
      await treasuryActor(tx, user.userId, existing.branchId);
      await treasuryAdmin(tx, user.userId, 'EDIT_SUPPLIER_TRANSACTION', id);
      const changed = await tx.supplierTransaction.updateMany({ where: { id, treasuryRevision: expectedRevision ?? -1 }, data: { treasuryRevision: { increment: 1 } } });
      if (changed.count !== 1) throw new AppError('This supplier transaction changed. Refresh before editing again.', 409, 'SUPPLIER_TRANSACTION_VERSION_CONFLICT');
      const reversal = existing.type === 'SUPPLIER_PAYMENT' ? await TreasuryService.reverseSource(tx, { sourceType: 'SUPPLIER_PAYMENT', sourceId: id, sourceRevision: existing.treasuryRevision, branchId: existing.branchId, userId: user.userId, reason: input.reason, boxId: input.reversalBoxId, excluded: Boolean(existing.treasuryExcludedReason) }) : null;
      const type = input.type ?? existing.type;
      const requestedDirection = input.direction ?? (type === 'SUPPLIER_ADJUSTMENT' ? existing.direction : undefined);
      const data: Prisma.SupplierTransactionUncheckedUpdateInput = { updatedById: user.userId, type, direction: resolveSupplierDirection(type, requestedDirection) };
      const currency = input.currency ?? existing.currency;
      if (type !== 'SUPPLIER_PAYMENT' && (input.currency !== undefined || input.paymentMethod !== undefined)) throw new ValidationError('Currency and payment method edits are only supported for supplier payments');
      const amount = assertPositiveMoney(input.amount ?? existing.amount.toFixed(2), currency);
      const effectiveAt = input.transactionDate ? businessDateToPrisma(input.transactionDate) : existing.transactionDate;
      const exchangeRate = currency !== existing.currency || input.transactionDate !== undefined ? await ExchangeRatesService.snapshotFor(currency, effectiveAt, tx) : existing.exchangeRate;
      Object.assign(data, { amount, currency, exchangeRate, baseAmount: toBaseAmount(amount, currency, exchangeRate, Prisma.Decimal.ROUND_HALF_UP) });
      if (input.paymentMethod !== undefined) data.paymentMethod = input.paymentMethod;
      if (input.transactionDate !== undefined) data.transactionDate = businessDateToPrisma(input.transactionDate);
      if (input.dueDate !== undefined) data.dueDate = input.dueDate === null ? null : businessDateToPrisma(input.dueDate);
      if (input.description !== undefined) data.description = input.description;
      if (input.reference !== undefined) data.reference = input.reference;
      if (input.notes !== undefined) data.notes = input.notes;
      const beforeBalance = await supplierBalance(existing.supplierId, tx);
      const updated = await SupplierTransactionsRepository.update(id, data, tx);
      const previousBox = currency === existing.currency && updated.paymentMethod === existing.paymentMethod ? reversal?.toBoxId ?? undefined : undefined;
      await TreasuryService.supplierPayment(tx, updated, { userId: user.userId, boxId: input.treasuryBoxId ?? previousBox, currentDate: true });
      const afterBalance = await supplierBalance(existing.supplierId, tx);
      await auditChange(existing, updated, fields, SupplierAuditAction.UPDATE, input.reason, user.userId, context, tx, beforeBalance, afterBalance);
      return serializeTransaction(updated);
    });
  }

  static remove(id: string, input: SupplierTransactionActionInput, user: SupplierMutationUser, context: SupplierRequestContext, scope?: BranchScope) { return this.setStatus(id, SupplierTransactionStatus.REMOVED, SupplierAuditAction.REMOVE, input, user, context, scope); }
  static restore(id: string, input: SupplierTransactionActionInput, user: SupplierMutationUser, context: SupplierRequestContext, scope?: BranchScope) { return this.setStatus(id, SupplierTransactionStatus.ACTIVE, SupplierAuditAction.RESTORE_TRANSACTION, input, user, context, scope); }

  private static async setStatus(id: string, status: SupplierTransactionStatus, action: SupplierAuditAction, input: SupplierTransactionActionInput, user: SupplierMutationUser, context: SupplierRequestContext, scope?: BranchScope) {
    assertSupplierAdmin(user);
    const expectedRevision = (await SupplierTransactionsRepository.findById(id))?.treasuryRevision;
    return runFinancialTransaction(async (tx) => {
      const existing = await requiredTransaction(id, tx);
      if (existing.status === status) throw new AppError(`Transaction is already ${status.toLowerCase()}`, 409, 'SUPPLIER_TRANSACTION_STATE_CONFLICT');
      if (existing.paymentMethod === 'CHEQUE' && await tx.cheque.findUnique({ where: { supplierTransactionId: id } })) {
        throw new ValidationError('Use the cheque register to cancel or bounce this supplier payment');
      }
      if (scope) {
        await assertRecordInScope('supplierTransaction', id, scope, tx);
        if (existing.type === 'SUPPLIER_PAYMENT') treasuryWriteBranch(scope);
      }
      await treasuryActor(tx, user.userId, existing.branchId);
      await treasuryAdmin(tx, user.userId, 'CHANGE_SUPPLIER_TRANSACTION_STATUS', id);
      const changed = await tx.supplierTransaction.updateMany({ where: { id, treasuryRevision: expectedRevision ?? -1 }, data: { treasuryRevision: { increment: 1 } } });
      if (changed.count !== 1) throw new AppError('This supplier transaction changed. Refresh and retry.', 409, 'SUPPLIER_TRANSACTION_VERSION_CONFLICT');
      if (status === 'REMOVED' && existing.type === 'SUPPLIER_PAYMENT') await TreasuryService.reverseSource(tx, { sourceType: 'SUPPLIER_PAYMENT', sourceId: id, sourceRevision: existing.treasuryRevision, branchId: existing.branchId, userId: user.userId, reason: input.reason, boxId: input.treasuryBoxId, excluded: Boolean(existing.treasuryExcludedReason) });
      const beforeBalance = await supplierBalance(existing.supplierId, tx);
      const updated = await SupplierTransactionsRepository.update(id, status === SupplierTransactionStatus.REMOVED ? { status, removedAt: new Date(), removedById: user.userId, removedReason: input.reason, updatedById: user.userId } : { status, removedAt: null, removedById: null, removedReason: null, updatedById: user.userId }, tx);
      if (status === 'ACTIVE' && updated.type === 'SUPPLIER_PAYMENT' && !updated.treasuryExcludedReason) {
        const previous = await tx.treasuryVoucher.findFirst({ where: { sourceType: 'SUPPLIER_PAYMENT', sourceId: id, type: 'PAYMENT' }, orderBy: { sourceRevision: 'desc' } });
        await TreasuryService.supplierPayment(tx, updated, { userId: user.userId, boxId: input.treasuryBoxId ?? previous?.fromBoxId ?? undefined, currentDate: true });
      }
      const afterBalance = await supplierBalance(existing.supplierId, tx);
      await auditChange(existing, updated, ['status','removedAt','removedReason'], action, input.reason, user.userId, context, tx, beforeBalance, afterBalance);
      return serializeTransaction(updated);
    });
  }
}

export async function summaryForWhere(where: Prisma.SupplierTransactionWhereInput, tx?: Prisma.TransactionClient) {
  const rows = await SupplierTransactionsRepository.summaryRows(where, tx);
  const base = (row: typeof rows[number]) => row._sum.baseAmount ?? ZERO_MONEY;
  const increases = rows.filter((r) => r.direction === 'INCREASE_OWED').map(r => r._sum.bookAmount ?? base(r));
  const decreases = rows.filter((r) => r.direction === 'DECREASE_OWED').map(r => r._sum.bookAmount ?? base(r));
  const paid = rows.filter((r) => r.type === 'SUPPLIER_PAYMENT').map(base);
  const credit = rows.filter((r) => r.type === 'SUPPLIER_CREDIT').map(base);
  return { balanceByCurrency: summaryNative(rows), valuationMethod: 'WEIGHTED_OPENING_BOOK_RATE_PER_CURRENCY', totalOwed: moneyToApiString(sumMoney(increases)), totalPaid: moneyToApiString(sumMoney(paid)), totalCredit: moneyToApiString(sumMoney(credit)), balance: moneyToApiString(subtractMoney(sumMoney(increases), sumMoney(decreases))), transactionCount: rows.reduce((n, r) => n + r._count._all, 0) };
}

async function supplierBalance(supplierId: string, tx: Prisma.TransactionClient) { return (await summaryForWhere({ supplierId, status: SupplierTransactionStatus.ACTIVE }, tx)).balance; }
async function requiredTransaction(id: string, tx: Prisma.TransactionClient) { const t = await SupplierTransactionsRepository.findById(id, tx); if (!t) throw new NotFoundError('Supplier transaction not found'); return t; }
async function loadActor(id: string, tx: Prisma.TransactionClient) { const actor = await tx.user.findUnique({ where: { id }, select: { fullName: true, username: true } }); if (!actor) throw new NotFoundError('User not found'); return actor; }
async function auditChange(before: NonNullable<Awaited<ReturnType<typeof SupplierTransactionsRepository.findById>>>, after: NonNullable<Awaited<ReturnType<typeof SupplierTransactionsRepository.findById>>>, fields: string[], action: SupplierAuditAction, reason: string, userId: string, context: SupplierRequestContext, tx: Prisma.TransactionClient, balanceBefore: string, balanceAfter: string) { const actor = await loadActor(userId, tx); await writeSupplierAudit({ recordType: SupplierAuditRecordType.SUPPLIER_TRANSACTION, recordId: before.id, supplierId: before.supplierId, supplierTransactionId: before.id, action, changedById: userId, changedByName: actor.fullName, changedByUsername: actor.username, reason, beforeValues: changedSnapshot(supplierTransactionSnapshot(before), fields), afterValues: changedSnapshot(supplierTransactionSnapshot(after), fields), affectedTotals: { balanceBefore, balanceAfter }, requestId: context.requestId, ipAddress: context.ipAddress }, tx); }
async function validateReceivingLink(supplierId: string, input: CreateSupplierTransactionInput, tx: Prisma.TransactionClient): Promise<void> {
  if (!input.supplierReceivingId) return;
  if (input.type !== 'SUPPLIER_DEBT') throw new ValidationError('Only supplier debt can be linked to a receiving document / يمكن ربط دين المورد فقط بمستند إدخال');
  const receiving = await SupplierTransactionsRepository.findReceiving(input.supplierReceivingId, tx);
  if (!receiving) throw new NotFoundError('Receiving document not found / مستند الإدخال غير موجود');
  if (receiving.supplierId !== supplierId) throw new ValidationError('Receiving document belongs to a different supplier / مستند الإدخال تابع لمورد آخر');
  if (await SupplierTransactionsRepository.findByReceivingId(input.supplierReceivingId, tx)) {
    throw new AppError('This receiving document is already linked to a supplier transaction / مستند الإدخال مرتبط بحركة مورد بالفعل', 409, 'RECEIVING_ALREADY_LINKED');
  }
}
function serializeTransaction(t: NonNullable<Awaited<ReturnType<typeof SupplierTransactionsRepository.findById>>>) {
  return {
    ...t,
    amount: moneyToApiString(t.amount, t.currency),
    transactionDate: prismaDateToBusinessDate(t.transactionDate),
    dueDate: t.dueDate ? prismaDateToBusinessDate(t.dueDate) : null,
    supplierReceiving: t.supplierReceiving ? { ...t.supplierReceiving, receivedOn: prismaDateToBusinessDate(t.supplierReceiving.receivedOn) } : null,
  };
}

async function replaySupplierPayment(previous: NonNullable<Awaited<ReturnType<typeof SupplierTransactionsRepository.findById>>>, supplierId: string, input: CreateSupplierTransactionInput, userId: string, scope: BranchScope, tx?: Prisma.TransactionClient) {
  if (previous.supplierId !== supplierId || previous.createdById !== userId || !scope.branchIds.includes(previous.branchId) ||
    previous.type !== input.type || previous.currency !== (input.currency ?? 'USD') ||
    !previous.amount.equals(input.amount) || prismaDateToBusinessDate(previous.transactionDate) !== input.transactionDate ||
    previous.paymentMethod !== (input.paymentMethod ?? null) || previous.description !== input.description ||
    previous.notes !== (input.notes ?? null) || previous.reference !== (input.reference ?? null) ||
    previous.supplierReceivingId !== (input.supplierReceivingId ?? null) ||
    previous.direction !== resolveSupplierDirection(input.type, input.direction) ||
    (previous.dueDate ? prismaDateToBusinessDate(previous.dueDate) : null) !== (input.dueDate ?? null)) {
    throw new AppError('This payment identifier was already used for another transaction.', 409, 'IDEMPOTENCY_CONFLICT');
  }
  const replay = (client: Prisma.TransactionClient) => TreasuryService.supplierPayment(client, previous, { boxId: input.treasuryBoxId, cheque: input.cheque });
  if (tx) await replay(tx); else await runFinancialTransaction(replay);
  return serializeTransaction(previous);
}
