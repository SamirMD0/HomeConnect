import { Currency, type ExpenseCategoryKind, type Prisma } from '@prisma/client';
import { AUTO_NOTE, noteOr } from '../../lib/automatic-notes';
import { AppError, AuthorizationError, NotFoundError, ValidationError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { businessDateToPrisma, parseBusinessDate } from '../financial/domain/business-date';
import { ExchangeRatesService } from '../financial/exchange-rates/exchange-rates.service';
import { treasuryAmount, treasuryBaseUsd } from './treasury-money';
import { assertExpenseKindAllowed, treasuryActor, treasuryAdmin, treasuryConcurrent, type TreasuryTx } from './treasury-policy';
import { treasuryFingerprint } from './treasury-posting';
import { treasuryReadContext } from './treasury-reads';
import { TreasuryService } from './treasury.service';
import { pageAnswer, pageWindow, type PageQuery } from './treasury-page';

export interface ExpenseCommand {
  branchId: string; userId: string; categoryId: string; boxId: string; businessDate: string;
  amount: string; currency: Currency; payee?: string | null; note?: string | null; reference?: string | null; requestId: string;
}

export async function recordExpense(tx: TreasuryTx, input: ExpenseCommand) {
  const actor = await treasuryActor(tx, input.userId, input.branchId);
  if (!['ADMIN', 'ACCOUNTANT'].includes(actor.role)) throw new AuthorizationError('Only an admin or accountant may record an expense');
  const category = await tx.expenseCategory.findUnique({ where: { id: input.categoryId } });
  if (!category?.isActive) throw new ValidationError('Choose an active expense category');
  assertExpenseKindAllowed(actor.role, category.kind);
  const date = parseBusinessDate(input.businessDate);
  const amount = treasuryAmount(input.amount, input.currency);
  if (amount.lte(0)) throw new ValidationError('Expense amount must be positive');
  const note = noteOr(input.note, AUTO_NOTE.expenseRecorded);
  const fingerprint = treasuryFingerprint({ branchId: input.branchId, userId: input.userId, categoryId: input.categoryId, boxId: input.boxId,
    date, amount: amount.toFixed(2), currency: input.currency, payee: input.payee?.trim() || null, note, reference: input.reference?.trim() || null });
  const previous = await tx.expense.findUnique({ where: { requestId: input.requestId } });
  if (previous) {
    if (previous.requestFingerprint !== fingerprint) throw new AppError('This expense request was already used differently', 409, 'IDEMPOTENCY_CONFLICT');
    return previous;
  }
  const exchangeRate = await ExchangeRatesService.snapshotFor(input.currency, businessDateToPrisma(date), tx);
  const expense = await tx.expense.create({ data: { branchId: input.branchId, categoryId: category.id, categoryKind: category.kind,
    businessDate: businessDateToPrisma(date), amount, currency: input.currency, exchangeRate, baseUsd: treasuryBaseUsd(amount, input.currency, exchangeRate),
    payee: input.payee?.trim() || null, note, reference: input.reference?.trim() || null, requestId: input.requestId,
    requestFingerprint: fingerprint, createdById: actor.id } });
  await TreasuryService.expenseMovement(tx, { branchId: input.branchId, userId: actor.id, boxId: input.boxId,
    sourceType: 'EXPENSE', sourceId: expense.id, amount, currency: expense.currency, exchangeRate, baseUsd: expense.baseUsd,
    businessDate: date, reason: note, capital: category.kind === 'CAPITAL_IN', categoryKind: category.kind });
  return expense;
}

export async function reverseExpense(tx: TreasuryTx, input: { branchId: string; userId: string; expenseId: string; reason?: string | null }) {
  await treasuryActor(tx, input.userId, input.branchId);
  await treasuryAdmin(tx, input.userId, 'REVERSE_EXPENSE', input.expenseId);
  const reason = noteOr(input.reason, AUTO_NOTE.expenseReversed);
  const expense = await tx.expense.findFirst({ where: { id: input.expenseId, branchId: input.branchId } });
  if (!expense) throw new NotFoundError('Expense not found');
  if (expense.reversedAt) {
    if (expense.reversalReason !== reason) throw new AppError('This expense was reversed with a different reason', 409, 'IDEMPOTENCY_CONFLICT');
    return expense;
  }
  await TreasuryService.reverseSource(tx, { ...input, sourceType: 'EXPENSE', sourceId: expense.id, reason });
  const changed = await tx.expense.updateMany({ where: { id: expense.id, reversedAt: null }, data: { reversedAt: new Date(), reversedById: input.userId, reversalReason: reason } });
  if (changed.count !== 1) throw treasuryConcurrent();
  return tx.expense.findUniqueOrThrow({ where: { id: expense.id } });
}

export async function listExpenseCategories(tx: TreasuryTx, userId: string, scope: BranchScope) {
  const { actor } = await treasuryReadContext(tx, userId, scope);
  if (!['ADMIN', 'ACCOUNTANT'].includes(actor.role)) throw new AuthorizationError();
  // Accountants see only active ordinary expense categories; owner-money kinds are admin-only.
  return tx.expenseCategory.findMany({ where: actor.role === 'ADMIN' ? {} : { isActive: true, kind: 'EXPENSE' }, orderBy: [{ kind: 'asc' }, { nameEn: 'asc' }] });
}

/** `requestId` becomes the new category's id, so a retry after a lost answer finds it instead of adding a second. */
export async function saveExpenseCategory(tx: TreasuryTx, input: { userId: string; id?: string; requestId?: string; nameEn?: string; nameAr?: string; kind?: ExpenseCategoryKind; isActive?: boolean }) {
  await treasuryAdmin(tx, input.userId, 'SAVE_EXPENSE_CATEGORY', input.id);
  const data = { ...(input.nameEn === undefined ? {} : { nameEn: input.nameEn.trim() }), ...(input.nameAr === undefined ? {} : { nameAr: input.nameAr.trim() }),
    ...(input.isActive === undefined ? {} : { isActive: input.isActive }) };
  if (data.nameEn === '' || data.nameAr === '') throw new ValidationError('English and Arabic names are required');
  if (input.id) {
    const category = await tx.expenseCategory.findUnique({ where: { id: input.id } });
    if (!category) throw new NotFoundError('Expense category not found');
    if (input.kind !== undefined && input.kind !== category.kind) throw new ValidationError('A category kind cannot be changed; create another category');
    return tx.expenseCategory.update({ where: { id: input.id }, data });
  }
  if (!data.nameEn || !data.nameAr) throw new ValidationError('English and Arabic names are required');
  const kind = input.kind ?? 'EXPENSE';
  if (input.requestId) {
    const previous = await tx.expenseCategory.findUnique({ where: { id: input.requestId } });
    if (previous) {
      if (previous.nameEn !== data.nameEn || previous.nameAr !== data.nameAr || previous.kind !== kind) throw new AppError('This category request was already used differently', 409, 'IDEMPOTENCY_CONFLICT');
      return previous;
    }
  }
  return tx.expenseCategory.create({ data: { ...(input.requestId ? { id: input.requestId } : {}), nameEn: data.nameEn, nameAr: data.nameAr, kind, isActive: input.isActive ?? true } });
}

export async function expenseReadWhere(tx: TreasuryTx, userId: string, scope: BranchScope): Promise<Prisma.ExpenseWhereInput> {
  const { actor, branchIds } = await treasuryReadContext(tx, userId, scope);
  if (!['ADMIN', 'ACCOUNTANT'].includes(actor.role)) throw new AuthorizationError();
  return { branchId: { in: branchIds }, ...(actor.role === 'ADMIN' ? {} : { createdById: actor.id }) };
}

type ExpenseListQuery = { from?: string; to?: string; categoryId?: string };
const listInclude = { category: true, branch: { select: { name: true } }, createdBy: { select: { fullName: true } }, photo: { select: { id: true, mime: true } } } satisfies Prisma.ExpenseInclude;
const listOrder: Prisma.ExpenseOrderByWithRelationInput[] = [{ businessDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }];

async function listWhere(tx: TreasuryTx, userId: string, scope: BranchScope, query: ExpenseListQuery): Promise<Prisma.ExpenseWhereInput> {
  const where = await expenseReadWhere(tx, userId, scope);
  if (query.from && query.to && query.from > query.to) throw new ValidationError('The start date must be on or before the end date');
  return { ...where, ...(query.categoryId ? { categoryId: query.categoryId } : {}), businessDate: {
    ...(query.from ? { gte: businessDateToPrisma(parseBusinessDate(query.from)) } : {}), ...(query.to ? { lte: businessDateToPrisma(parseBusinessDate(query.to)) } : {}),
  } };
}

export async function listExpenses(tx: TreasuryTx, userId: string, scope: BranchScope, query: ExpenseListQuery = {}) {
  return tx.expense.findMany({ where: await listWhere(tx, userId, scope, query), include: listInclude, orderBy: listOrder });
}

export async function pageExpenses(tx: TreasuryTx, userId: string, scope: BranchScope, query: ExpenseListQuery & PageQuery) {
  const where = await listWhere(tx, userId, scope, query);
  const rows = await tx.expense.findMany({ where, include: listInclude, orderBy: listOrder, ...pageWindow(query) });
  return pageAnswer(rows, await tx.expense.count({ where }), query);
}
