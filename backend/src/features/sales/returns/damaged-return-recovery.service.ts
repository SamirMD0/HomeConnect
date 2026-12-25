import { requireCurrentAdmin } from '../../../lib/admin-verification';
import { NotFoundError, ValidationError } from '../../../lib/errors';
import type { BranchScope } from '../../branches/branch-scope';
import { assertRecordInScope } from '../../branches/parent-branch';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { BranchStockService } from '../../inventory/branch-stock.service';
import { applyInventoryCost, unitCostForDisplay, type CostBasis } from '../../inventory/inventory-cost';
import { normalizeRequiredReason } from '../../inventory/inventory.validator';
import { writeSalesAudit } from '../audit/sales-audit';
import { assertSalesAdmin } from '../authorization/sales-policy';
import { SalesConflictError } from '../domain/sales-errors';
import type { SalesMutationUser, SalesRequestContext } from '../domain/sales-types';
import { SalesReturnsRepository } from './sales-returns.repository';
import { serializeSalesReturn } from './sales-returns.service';

export class DamagedReturnRecoveryService {
  static async recover(returnId: string, itemId: string, reasonText: string, user: SalesMutationUser,
    context: SalesRequestContext, scope: BranchScope, warehouseId?: string | null) {
    assertSalesAdmin(user);
    const branchId = BranchStockService.writeBranch(scope);
    const reason = normalizeRequiredReason(reasonText);
    return runFinancialTransaction(async tx => {
      await requireCurrentAdmin(user.userId, {action: 'RETURN_DAMAGED_STOCK', recordType: 'SALES_RETURN', recordId: returnId,
        domainLabel: 'damaged return recovery', ipAddress: context.ipAddress}, tx);
      await assertRecordInScope('salesReturn', returnId, scope, tx);
      const record = await SalesReturnsRepository.findById(returnId, tx);
      if (!record || record.branchId !== branchId) throw new NotFoundError('Sales return not found');
      const item = record.items.find(row => row.id === itemId);
      if (!item) throw new NotFoundError('Return item not found');
      if (record.reversal || record.reversesReturnId || item.recoveredAt) throw new SalesConflictError('This return can no longer be put back in stock / لا يمكن إعادة هذا المرتجع إلى المخزون');
      if (!['DAMAGED', 'QUARANTINE'].includes(item.stockDisposition) || !item.productId || !item.salesOrderStockFulfillmentId || item.quantity <= 0) {
        throw new ValidationError('Choose a damaged or quarantined stock item / اختر منتجًا تالفًا أو معزولًا من المخزون');
      }
      const fulfillment = await tx.salesOrderStockFulfillment.findUniqueOrThrow({where: {id: item.salesOrderStockFulfillmentId}});
      let costUsd = item.costUsd;
      const costBasis = item.costBasis as CostBasis | null ?? 'ESTIMATED';
      if (costUsd == null) {
        const product = await tx.product.findUniqueOrThrow({where: {id: item.productId}});
        costUsd = applyInventoryCost({valuedQuantity: product.valuedQuantity, inventoryValueUsd: product.inventoryValueUsd,
          costBasis: product.costBasis as CostBasis}, item.quantity, {kind: 'SAVED', costUsd: null}).costUsd;
      }
      const result = await BranchStockService.change(tx, {productId: item.productId, branchId, warehouseId,
        originalMovementId: fulfillment.stockMovementId, quantityChange: item.quantity, movementType: 'SALE_RETURN_SELLABLE',
        valuation: {kind: 'SAVED', costUsd, costBasis}, userId: user.userId, reason,
        referenceType: 'DAMAGED_RETURN_RECOVERY', referenceId: item.id});
      const changed = await tx.salesReturnItem.updateMany({where: {id: item.id, recoveredAt: null, recoveryStockMovementId: null},
        data: {costUsd, unitCostUsd: unitCostForDisplay(costUsd, item.quantity), costBasis, damagedLossUsd: 0,
          recoveredAt: new Date(), recoveredById: user.userId, recoveryReason: reason, recoveryStockMovementId: result.movement!.id}});
      if (changed.count !== 1) throw new SalesConflictError('This return was already put back in stock / أُعيد هذا المرتجع إلى المخزون بالفعل');
      const actor = await SalesReturnsRepository.findActor(user.userId, tx);
      await writeSalesAudit({recordType: 'SALES_ORDER', recordId: record.salesOrderId, salesOrderId: record.salesOrderId,
        action: 'RESTORE_STOCK', reason, changedById: user.userId, changedByName: actor!.fullName, changedByUsername: actor!.username,
        beforeValues: {returnId, itemId, stockDisposition: item.stockDisposition},
        afterValues: {returnId, itemId, recoveredQuantity: item.quantity, movementId: result.movement!.id},
        requestId: context.requestId, ipAddress: context.ipAddress}, tx);
      return serializeSalesReturn((await SalesReturnsRepository.findById(returnId, tx))!);
    });
  }
}
