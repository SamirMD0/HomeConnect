import { randomUUID } from 'node:crypto';
import { Prisma, type Currency, type PrismaClient } from '@prisma/client';
import { todayInBusinessTimezone } from '../features/financial/domain/business-date';
import { runFinancialTransaction } from '../features/financial/infrastructure/transaction';
import { TreasuryService } from '../features/treasury/treasury.service';

/**
 * Puts synthetic cash into a test user's own custody so a later cash refund has
 * money on hand. The TEST_FUNDING source is the convention the treasury suites use.
 */
export async function fundTestCustody(input: { branchId: string; userId: string; amount: string; currency?: Currency; exchangeRate?: string }) {
  const currency = input.currency ?? 'USD';
  return runFinancialTransaction(tx => TreasuryService.receive(tx, {
    branchId: input.branchId, userId: input.userId, amount: input.amount, currency,
    exchangeRate: input.exchangeRate ?? (currency === 'USD' ? '1' : '89500'), businessDate: todayInBusinessTimezone(),
    sourceType: 'TEST_FUNDING', sourceId: randomUUID(), method: 'CASH',
  }));
}

/**
 * Deletes the treasury rows that pre-treasury suites now create as a side effect:
 * every row in their own branches, and the custody boxes and vouchers of their own
 * users in a shared fixture branch. A surviving box touched by a deleted voucher has
 * its cached balance recomputed from its remaining entries, so ledger checks stay true.
 */
export async function deleteTreasuryRowsFor(db: PrismaClient, owned: { branchIds?: string[]; userIds?: string[] }) {
  const branchIds = owned.branchIds ?? [];
  const userIds = owned.userIds ?? [];
  if (!branchIds.length && !userIds.length) return;
  await db.$transaction(async tx => {
    const boxIds = (await tx.cashBox.findMany({
      where: { OR: [{ branchId: { in: branchIds } }, { ownerUserId: { in: userIds } }] }, select: { id: true },
    })).map(box => box.id);
    const viaEntries = (await tx.treasuryEntry.findMany({ where: { boxId: { in: boxIds } }, select: { voucherId: true } })).map(e => e.voucherId);
    const voucherIds = [...new Set([...viaEntries, ...(await tx.treasuryVoucher.findMany({
      where: { OR: [
        { branchId: { in: branchIds } }, { createdById: { in: userIds } }, { confirmedById: { in: userIds } },
        { rejectedById: { in: userIds } }, { fromBoxId: { in: boxIds } }, { toBoxId: { in: boxIds } },
      ] }, select: { id: true },
    })).map(v => v.id)])];
    const survivors = [...new Set((await tx.treasuryEntry.findMany({
      where: { voucherId: { in: voucherIds }, boxId: { notIn: boxIds } }, select: { boxId: true },
    })).map(e => e.boxId))];
    await tx.treasuryDailyClose.deleteMany({ where: { OR: [
      { branchId: { in: branchIds } }, { boxId: { in: boxIds } }, { closedById: { in: userIds } }, { adjustmentVoucherId: { in: voucherIds } },
    ] } });
    await tx.staffShortage.deleteMany({ where: { OR: [
      { branchId: { in: branchIds } }, { userId: { in: userIds } }, { createdById: { in: userIds } }, { settledVoucherId: { in: voucherIds } },
    ] } });
    await tx.treasuryEntry.deleteMany({ where: { voucherId: { in: voucherIds } } });
    await tx.treasuryVoucher.deleteMany({ where: { id: { in: voucherIds }, reversesVoucherId: { not: null } } });
    await tx.treasuryVoucher.deleteMany({ where: { id: { in: voucherIds } } });
    for (const boxId of survivors) {
      const sum = await tx.treasuryEntry.aggregate({ where: { boxId }, _sum: { amount: true } });
      await tx.cashBox.update({ where: { id: boxId }, data: { balance: sum._sum.amount ?? new Prisma.Decimal(0), version: { increment: 1 } } });
    }
    await tx.cashBoxKeeper.deleteMany({ where: { OR: [{ boxId: { in: boxIds } }, { userId: { in: userIds } }, { grantedById: { in: userIds } }] } });
    await tx.cashBox.deleteMany({ where: { id: { in: boxIds } } });
    await tx.treasurySequence.deleteMany({ where: { branchId: { in: branchIds } } });
  }, { timeout: 60000 });
}
