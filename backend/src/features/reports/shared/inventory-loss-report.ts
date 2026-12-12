import { Prisma } from '@prisma/client';
import { prisma } from '../../../lib/prisma';
import type { BranchScope } from '../../branches/branch-scope';
import { scopeWhere } from '../../branches/branch-scope';
import { currentCostShare, type CostBasis } from '../../inventory/inventory-cost';

const D = Prisma.Decimal.clone({precision: 50, rounding: Prisma.Decimal.ROUND_HALF_UP});
const money = (amount: Prisma.Decimal) => amount.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
const productSelect = {id: true, name: true, valuedQuantity: true, inventoryValueUsd: true, costBasis: true} as const;

/** Losses have their own section. Recovery credits belong to the recovery date,
 * so putting an old damaged return on the shelf does not rewrite old months. */
export async function inventoryLossReport(from: Date, toExclusive: Date, scope: BranchScope) {
  const [movements, returns, recoveries, transfers] = await Promise.all([
    prisma.stockMovement.findMany({where: {OR: [{branchId: {in: scope.branchIds}},
      ...(scope.mode === 'all' && scope.includeUnassigned ? [{branchId: null}] : [])],
      createdAt: {gte: from, lt: toExclusive}, quantityChange: {lt: 0}, movementType: {in: ['DAMAGE_LOSS', 'STOCK_COUNT', 'UNASSIGNED_WRITE_OFF']}},
      select: {id: true, productId: true, branchId: true, movementType: true, quantityChange: true, costUsd: true, costBasis: true, product: {select: productSelect}}}),
    prisma.salesReturnItem.findMany({where: {salesReturn: {...scopeWhere(scope), returnDate: {gte: from, lt: toExclusive}}, stockDisposition: {in: ['DAMAGED', 'QUARANTINE']}},
      select: {id: true, productId: true, costUsd: true, costBasis: true, quantity: true, stockMovementId: true, recoveredAt: true,
        product: {select: productSelect}, salesReturn: {select: {branchId: true}}}}),
    prisma.salesReturnItem.findMany({where: {salesReturn: scopeWhere(scope), recoveredAt: {gte: from, lt: toExclusive}},
      select: {id: true, productId: true, costUsd: true, costBasis: true, salesReturn: {select: {branchId: true}}}}),
    prisma.inventoryCostAdjustment.findMany({where: {branchId: {in: scope.branchIds}, kind: 'TRANSFER_LOSS', createdAt: {gte: from, lt: toExclusive}}}),
  ]);
  const rows: Array<{id: string; productId: string | null; branchId: string | null; kind: string; amountUsd: string; costBasis: string}> = [];
  let total = new D(0), estimatedLineCount = 0;
  function add(id: string, productId: string | null, branchId: string | null, kind: string, amount: Prisma.Decimal, basis: string | null) {
    total = total.plus(amount);
    if (basis !== 'ACTUAL') estimatedLineCount++;
    rows.push({id, productId, branchId, kind, amountUsd: money(amount), costBasis: basis === 'ACTUAL' ? 'ACTUAL' : 'ESTIMATED'});
  }
  const fallback = (product: typeof movements[number]['product'] | null, quantity: number) => product
    ? currentCostShare({...product, costBasis: product.costBasis as CostBasis}, Math.abs(quantity)).mul(Math.sign(quantity)) : new D(0);
  for (const row of movements) add(row.id, row.productId, row.branchId, row.movementType, row.costUsd?.negated() ?? fallback(row.product, -row.quantityChange), row.costBasis);
  for (const row of returns) {
    // A recovered return's reversal removes shelf stock, rather than reversing
    // the original damage loss a second time.
    if (row.quantity < 0 && row.stockMovementId) continue;
    add(row.id, row.productId, row.salesReturn.branchId, 'DAMAGED_RETURN_LOSS', row.costUsd ?? fallback(row.product, row.quantity), row.costBasis);
  }
  for (const row of recoveries) add(row.id, row.productId, row.salesReturn.branchId, 'DAMAGED_RETURN_RECOVERY', (row.costUsd ?? new D(0)).negated(), row.costBasis);
  for (const row of transfers) add(row.id, row.productId, row.branchId, 'TRANSFER_LOSS', row.amountUsd.negated(), row.costBasis);
  return {currency: 'USD' as const, totalLossUsd: money(total), estimatedLineCount, rows};
}
