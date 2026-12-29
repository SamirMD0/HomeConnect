import { supplierLedger } from '../../suppliers/domain/supplier-ledger';
import { scopeWhere, type BranchScope } from '../../branches/branch-scope';
import { SupplierTransactionStatus, type Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import { scopeKey, sharedLoad } from '../shared/shared-load';

const include = {
  supplier: { select: { id: true, name: true, companyName: true, isActive: true } },
} satisfies Prisma.SupplierTransactionInclude;

export type SupplierAnalyticsTransaction = Prisma.SupplierTransactionGetPayload<{ include: typeof include }> & { balanceByCurrency?: { USD: string; LBP: string } };

export class SupplierAnalyticsRepository {
  static load(includeArchived: boolean, scope: BranchScope): Promise<SupplierAnalyticsTransaction[]> {
    return sharedLoad('supplier-analytics', [includeArchived, scopeKey(scope)], () =>
      this.read(includeArchived, scope)
    );
  }

  private static async read(includeArchived: boolean, scope: BranchScope): Promise<SupplierAnalyticsTransaction[]> {
    const rows = await prisma.supplierTransaction.findMany({
      where: { ...scopeWhere(scope),
        status: SupplierTransactionStatus.ACTIVE,
        ...(!includeArchived ? { supplier: { isActive: true } } : {}),
      },
      include: {...include, branch:{select:{name:true}}},
      orderBy: [{ transactionDate: 'asc' }, { id: 'asc' }],
    });
    const bySupplier = new Map<string, typeof rows>();
    for (const row of rows) {
      const own = bySupplier.get(row.supplierId);
      if (own) own.push(row);
      else bySupplier.set(row.supplierId, [row]);
    }
    const ledgers = new Map([...bySupplier].map(([id, own]) => [id, supplierLedger(own)]));
    return rows.map(row => ({ ...row, amount: ledgers.get(row.supplierId)!.entries.get(row.id)!.bookEffect.abs(), balanceByCurrency: ledgers.get(row.supplierId)!.balances }));
  }
}

