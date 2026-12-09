import { supplierLedger, supplierSummaryRows } from '../domain/supplier-ledger';
import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { Prisma, SupplierTransactionDirection, SupplierTransactionStatus } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { findSearchMatchIds } from '../../../lib/search-query';

export const supplierInclude = {
  createdBy: { select: { id: true, fullName: true, username: true } },
  updatedBy: { select: { id: true, fullName: true, username: true } },
} satisfies Prisma.SupplierInclude;

export class SuppliersRepository {
  static findById(id: string, tx?: Prisma.TransactionClient) {
    return (tx ?? prisma).supplier.findUnique({ where: { id }, include: supplierInclude });
  }
  static async list(params: { search?: string; isActive?: boolean; sortBy: 'name'|'createdAt'|'balance'; sortOrder: 'asc'|'desc'; skip: number; take: number }, scope: BranchScope) {
    const matchedIds = await findSearchMatchIds('supplier', params.search, undefined, scope);
    const where: Prisma.SupplierWhereInput = {
      ...scopeWhere(scope),
      ...(params.isActive === undefined ? {} : { isActive: params.isActive }),
      ...(matchedIds ? { id: { in: matchedIds } } : {}),
    };
    const orderField = params.sortBy === 'balance' ? 'name' : params.sortBy;
    const [items, total] = await Promise.all([
      prisma.supplier.findMany({ where, include: supplierInclude, skip: params.skip, take: params.take, orderBy: [{ [orderField]: params.sortOrder }, { id: 'asc' }] }),
      prisma.supplier.count({ where }),
    ]);
    return { items, total };
  }
  static async listAllForBalance(params: { search?: string; isActive?: boolean }, scope: BranchScope) {
    const matchedIds = await findSearchMatchIds('supplier', params.search, undefined, scope);
    const where: Prisma.SupplierWhereInput = {
      ...scopeWhere(scope),
      ...(params.isActive === undefined ? {} : { isActive: params.isActive }),
      ...(matchedIds ? { id: { in: matchedIds } } : {}),
    };
    return prisma.supplier.findMany({ where, include: supplierInclude, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  }
  static async create(data: Prisma.SupplierUncheckedCreateInput, tx: Prisma.TransactionClient) { return tx.supplier.create({ data, include: supplierInclude }); }
  static update(id: string, data: Prisma.SupplierUncheckedUpdateInput, tx: Prisma.TransactionClient) { return tx.supplier.update({ where: { id }, data, include: supplierInclude }); }
  static transactionCount(id: string, tx: Prisma.TransactionClient) { return tx.supplierTransaction.count({ where: { supplierId: id } }); }
  static receivingCount(id: string, tx: Prisma.TransactionClient) { return tx.supplierReceiving.count({ where: { supplierId: id } }); }
  static deleteAudits(id: string, tx: Prisma.TransactionClient) { return tx.supplierAudit.deleteMany({ where: { supplierId: id } }); }
  static delete(id: string, tx: Prisma.TransactionClient) { return tx.supplier.delete({ where: { id } }); }
  static async balances(supplierIds: string[], tx?: Prisma.TransactionClient) {
    const rows = await (tx ?? prisma).supplierTransaction.findMany({ where: { supplierId: { in: supplierIds }, status: 'ACTIVE' } });
    const result = new Map<string, { increase: string; decrease: string; balances: { USD: string; LBP: string } }>();
    for (const id of supplierIds) {
      const group = rows.filter(row => row.supplierId === id), ledger = supplierLedger(group);
      const increase = group.filter(row => row.direction === 'INCREASE_OWED').reduce((sum, row) => sum.plus(ledger.entries.get(row.id)!.bookEffect), new Prisma.Decimal(0));
      result.set(id, { increase: increase.toFixed(2), decrease: increase.minus(ledger.balanceUsd).toFixed(2), balances: ledger.balances });
    }
    return result;
  }
  static async summaryRows(supplierId: string, tx?: Prisma.TransactionClient) {
    return supplierSummaryRows(await (tx ?? prisma).supplierTransaction.findMany({ where: { supplierId, status: 'ACTIVE' } }));
  }
}
