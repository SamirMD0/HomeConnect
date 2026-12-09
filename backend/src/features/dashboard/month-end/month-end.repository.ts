import { supplierLedger } from '../../suppliers/domain/supplier-ledger';
import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { SupplierTransactionStatus } from '@prisma/client';
import { prisma } from '../../../lib/prisma';

export class MonthEndRepository {
  static async loadOperationalRecords(scope: BranchScope) {
    const [supplierTransactions, serviceJobs, advances] = await Promise.all([
      prisma.supplierTransaction.findMany({
        where: { ...scopeWhere(scope),  status: SupplierTransactionStatus.ACTIVE },
        select: {
          id: true,
          supplierId: true,
          type: true,
          direction: true,
          amount: true, baseAmount: true, currency: true, createdAt: true,
          transactionDate: true,
          supplier: { select: { isActive: true } },
        },
      }),
      prisma.serviceJob.findMany({ where: scopeWhere(scope),
        select: {
          id: true,
          status: true,
          serviceCreatedDate: true,
          completedAt: true,
          cancelledAt: true,
        },
      }),
      prisma.customerAdvance.findMany({ where: scopeWhere(scope), include: { applications: true, refunds: true, payment: { select: { voidedAt: true } } } }),
    ]);
    const ledgers = new Map([...new Set(supplierTransactions.map(row => row.supplierId))].map(id => [id, supplierLedger(supplierTransactions.filter(row => row.supplierId === id))]));
    return { supplierTransactions: supplierTransactions.map(row => ({ ...row, amount: ledgers.get(row.supplierId)!.entries.get(row.id)!.bookEffect.abs(), nativeAmount: row.amount })), serviceJobs, advances };
  }
}

export type MonthEndOperationalRecords = Awaited<ReturnType<typeof MonthEndRepository.loadOperationalRecords>>;

