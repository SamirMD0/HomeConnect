import { supplierLedger, supplierSummaryRows } from '../domain/supplier-ledger';
import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { supplierBranch } from '../../branches/parent-branch';
import { Prisma, SupplierTransactionStatus } from '@prisma/client';
import { TreasuryService } from '../../treasury/treasury.service';
import type { ChequeDetails } from '../../treasury/cheque-validation';
import { prisma } from '../../../lib/prisma';
import { findSearchMatchIds } from '../../../lib/search-query';
import { SupplierLedgerQueryInput } from './supplier-transactions.validator';

export const supplierTransactionInclude = {
  supplier: { select: { id: true, name: true, phone: true, companyName: true, isActive: true } },
  createdBy: { select: { id: true, fullName: true, username: true } },
  updatedBy: { select: { id: true, fullName: true, username: true } },
  removedBy: { select: { id: true, fullName: true, username: true } },
  supplierReceiving: {
    select: {
      id: true, referenceNumber: true, receivedOn: true,
      _count: { select: { receipts: { where: { deletedAt: null, replacedAt: null } } } },
      items: { select: { quantity: true, product: { select: { id: true, name: true, sku: true } } }, orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] },
    },
  },
  // Bill pages attached straight to this entry (payments, purchases without stock).
  _count: { select: { bills: { where: { deletedAt: null, replacedAt: null } } } },
} satisfies Prisma.SupplierTransactionInclude;

export interface SupplierSearchMatch {
  transactionIds: string[];
  supplierIds: string[];
}

/**
 * Resolves a supplier-ledger search term to matching transaction and supplier
 * ids. Returns null when there is no term, meaning "apply no search filter".
 */
export async function resolveSupplierSearch(search: string | undefined, scope: BranchScope): Promise<SupplierSearchMatch | null> {
  if (!search?.trim()) return null;
  const [transactionIds, supplierIds] = await Promise.all([
    findSearchMatchIds('supplierTransaction', search, undefined, scope),
    findSearchMatchIds('supplier', search, undefined, scope),
  ]);
  return { transactionIds: transactionIds ?? [], supplierIds: supplierIds ?? [] };
}

export function supplierTransactionWhere(
  query: Partial<SupplierLedgerQueryInput> & { supplierId?: string; searchMatch?: SupplierSearchMatch | null }, scope: BranchScope
): Prisma.SupplierTransactionWhereInput {
  return {
    ...scopeWhere(scope),
    ...(query.supplierId ? { supplierId: query.supplierId } : {}),
    ...(query.type ? { type: query.type } : {}), ...(query.direction ? { direction: query.direction } : {}),
    ...(!query.includeRemoved ? { status: SupplierTransactionStatus.ACTIVE } : {}),
    ...(query.dateFrom || query.dateTo ? { transactionDate: { ...(query.dateFrom ? { gte: new Date(`${query.dateFrom}T00:00:00.000Z`) } : {}), ...(query.dateTo ? { lte: new Date(`${query.dateTo}T00:00:00.000Z`) } : {}) } } : {}),
    // Search is resolved to ids up-front by resolveSupplierSearch() and passed
    // in as searchMatch, so this stays a pure synchronous where-builder.
    ...(query.searchMatch ? { OR: [
      { id: { in: query.searchMatch.transactionIds } },
      { supplierId: { in: query.searchMatch.supplierIds } },
    ] } : {}),
  };
}

export class SupplierTransactionsRepository {
  static findById(id: string, tx?: Prisma.TransactionClient) { return (tx ?? prisma).supplierTransaction.findUnique({ where: { id }, include: supplierTransactionInclude }); }
  static async create(
    data: Omit<Prisma.SupplierTransactionUncheckedCreateInput, 'baseAmount' | 'branchId' | 'cheque'> & {
      cheque?: ChequeDetails;
      baseAmount?: Prisma.SupplierTransactionUncheckedCreateInput['baseAmount'];
      treasuryBoxId?: string;
    },
    tx: Prisma.TransactionClient
  ) {
    const { treasuryBoxId, cheque, ...record } = data;
    const currency = data.currency ?? 'USD';
    if (data.type === 'SUPPLIER_PAYMENT' && currency === 'LBP') {
      const opening = await tx.supplierTransaction.findMany({ where: { supplierId: data.supplierId, status: 'ACTIVE', transactionDate: { lte: new Date(data.transactionDate) } } });
      const probe = { id: '~new', supplierId: data.supplierId, amount: new Prisma.Decimal(data.amount.toString()), currency, baseAmount: new Prisma.Decimal((data.baseAmount ?? data.amount).toString()), direction: 'DECREASE_OWED', transactionDate: new Date(data.transactionDate), createdAt: new Date() };
      const effect = supplierLedger([...opening, probe]).entries.get(probe.id)!;
      record.fxOpeningRate = effect.openingRate;
      record.fxDifferenceUsd = probe.baseAmount.minus(effect.bookEffect.abs());
    }
    const transaction = await tx.supplierTransaction.create({
      data: { ...record, branchId: await supplierBranch(data.supplierId, tx), baseAmount: data.baseAmount ?? data.amount },
      include: supplierTransactionInclude,
    });
    await TreasuryService.supplierPayment(tx, transaction, { boxId: treasuryBoxId, cheque });
    return transaction;
  }
  static findReceiving(id: string, tx: Prisma.TransactionClient) {
    return tx.supplierReceiving.findUnique({ where: { id }, select: { id: true, supplierId: true } });
  }
  static findByReceivingId(supplierReceivingId: string, tx: Prisma.TransactionClient) {
    return tx.supplierTransaction.findUnique({ where: { supplierReceivingId }, select: { id: true } });
  }
  static async update(id: string, data: Prisma.SupplierTransactionUncheckedUpdateInput, tx: Prisma.TransactionClient) {
    const updated = await tx.supplierTransaction.update({ where: { id }, data, include: supplierTransactionInclude });
    if (updated.type !== 'SUPPLIER_PAYMENT' || updated.currency === 'USD' || updated.status !== 'ACTIVE') return updated;
    const opening = await tx.supplierTransaction.findMany({ where: { supplierId: updated.supplierId, status: 'ACTIVE', id: { not: id }, transactionDate: { lte: updated.transactionDate } } });
    const effect = supplierLedger([...opening, updated]).entries.get(id)!;
    return tx.supplierTransaction.update({ where: { id }, data: { fxOpeningRate: effect.openingRate,
      fxDifferenceUsd: updated.baseAmount.minus(effect.bookEffect.abs()) }, include: supplierTransactionInclude });
  }
  static async list(query: SupplierLedgerQueryInput, scope: BranchScope, supplierId?: string) {
    const searchMatch = await resolveSupplierSearch(query.search, scope);
    const where = supplierTransactionWhere({ ...query, supplierId, searchMatch }, scope);
    const orderBy: Prisma.SupplierTransactionOrderByWithRelationInput[] = query.sortBy === 'supplier'
      ? [{ supplier: { name: query.sortOrder } }, { transactionDate: 'desc' }, { id: 'asc' }]
      : [{ [query.sortBy]: query.sortOrder }, { createdAt: 'desc' }, { id: 'asc' }];
    const [items, total] = await Promise.all([
      prisma.supplierTransaction.findMany({ where, include: supplierTransactionInclude, skip: (query.page - 1) * query.pageSize, take: query.pageSize, orderBy }),
      prisma.supplierTransaction.count({ where }),
    ]);
    return { items, total, where };
  }
  static async summaryRows(where: Prisma.SupplierTransactionWhereInput, tx?: Prisma.TransactionClient) { return supplierSummaryRows(await (tx ?? prisma).supplierTransaction.findMany({ where })); }
  static supplierCount(where: Prisma.SupplierTransactionWhereInput) { return prisma.supplierTransaction.findMany({ where, distinct: ['supplierId'], select: { supplierId: true } }).then((r) => r.length); }
}
