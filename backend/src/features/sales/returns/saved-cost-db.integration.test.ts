import { prisma as db } from '../../../lib/prisma';
import { Decimal } from '@prisma/client/runtime/library';
import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.unmock('../../../lib/user-session-status');
import { businessDateToPrisma, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { BranchStockService } from '../../inventory/branch-stock.service';
import { postSupplierReceiving, SupplierReceivingsService } from '../../inventory/receiving/supplier-receivings.service';
import { SalesOrderInventoryService } from '../sales-orders/sales-order-inventory.service';
import { returnSalesOrderSchema } from '../sales-orders/sales-orders.validator';
import { SalesReturnsService } from './sales-returns.service';
import { SalesReturnReversalsService } from './sales-return-reversals.service';
import { loadErpReport } from '../../reports/rows/erp-reports';
import { resolveReportsPeriod } from '../../reports/shared/reports-period';
import { DebtsService } from '../../financial/debts/debts.service';
import { StockTransfersService } from '../../stock-transfers/stock-transfers.service';
import { InstallmentPlansService } from '../../financial/installment-plans/installment-plans.service';
import { inventoryCostChecks } from '../../maintenance/invariants/inventory-cost-invariants';
import { fundTestCustody } from '../../../test/treasury-cleanup';

const admin = {userId: randomUUID(), role: 'ADMIN'};
const branchId = randomUUID();
const scope = {mode: 'single' as const, branchIds: [branchId]};
const context = {branchScope: scope};
const reason = 'Made-up saved cost acceptance fixture';
const period = () => resolveReportsPeriod({period: 'today'}, todayInBusinessTimezone());
const balance = async (id: string) => {
  const row = await db.product.findUniqueOrThrow({where: {id}});
  return [row.valuedQuantity, row.inventoryValueUsd.toFixed(6), row.averageCostUsd?.toFixed(6) ?? null];
};
async function buy(productId: string, quantity: number, costUsd: string) {
  return runFinancialTransaction(tx => BranchStockService.change(tx, {productId, branchId, quantityChange: quantity,
    valuation: {kind: 'PURCHASE', costUsd}, movementType: 'PURCHASE_RECEIPT', userId: admin.userId, reason}));
}
async function sale(quantity = 3, value = '1000') {
  const productId = randomUUID(), orderId = randomUUID(), itemId = randomUUID();
  await db.product.create({data: {id: productId, sku: productId, name: 'Made-up saved cost fridge', model: 'SAVED', trackStock: true, createdById: admin.userId}});
  await buy(productId, quantity, value);
  const today = businessDateToPrisma(todayInBusinessTimezone());
  const total = (quantity * 500).toFixed(2);
  await db.salesOrder.create({data: {id: orderId, branchId, orderNumber: orderId, salesChannel: 'SHOP_DIRECT', orderDate: today,
    deliveredAt: today, fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID', settlement: 'NONE',
    itemsSubtotal: total, totalAmount: total, paidAmount: total, remainingAmount: '0', currency: 'USD', exchangeRate: '1',
    baseSubtotal: total, baseTotalAmount: total, basePaidAmount: total, baseRemainingAmount: '0', createdById: admin.userId}});
  await db.salesOrderItem.create({data: {id: itemId, salesOrderId: orderId, productId, productNameSnapshot: 'Made-up fridge',
    quantity, unitPrice: '500', lineTotal: total, baseUnitPrice: '500', baseLineTotal: total,
    taxRateSnapshot: '0', taxCodeSnapshot: 'ZERO', unitPriceExVat: '500', vatAmount: '0', lineTotalIncVat: total}});
  await SalesOrderInventoryService.deductStock(orderId, {itemIds: [itemId]}, admin, context);
  const fulfillment = await db.salesOrderStockFulfillment.findFirstOrThrow({where: {salesOrderId: orderId}});
  return {productId, orderId, itemId, fulfillment};
}
function post(fixture: Awaited<ReturnType<typeof sale>>, quantity = 1, disposition = 'SELLABLE') {
  return SalesReturnsService.create(fixture.orderId, returnSalesOrderSchema.parse({idempotencyKey: randomUUID(),
    items: [{salesOrderItemId: fixture.itemId, quantity, stockDisposition: disposition}], refundMethod: 'CASH_OUT', reason}), admin, context, scope);
}

describe.runIf(process.env.RUN_AVERAGE_COST_DB_TESTS === '1')('saved sale and return costs in real transactions', () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    expect(['localhost', '127.0.0.1']).toContain(url.hostname);
    expect(['/homeconnect_test_phase2b', '/homeconnect_ci_phase4_phase5_phase6']).toContain(url.pathname);
    await db.user.create({data: {id: admin.userId, username: admin.userId, password: 'unused', fullName: 'Saved cost test admin', role: 'ADMIN'}});
    await db.branch.create({data: {id: branchId, code: branchId, name: 'Saved cost test branch ' + branchId, createdById: admin.userId}});
    // Phase 3A: cash refunds now leave the processing user's custody, so give the test admin synthetic cash.
    await fundTestCustody({branchId, userId: admin.userId, amount: '1000000'});
    await db.businessSettings.upsert({where: {id: 'primary'}, create: {id: 'primary', returnWindowDays: 14}, update: {}});
  });
  afterAll(async () => {
    await db.branch.updateMany({where: {createdById: admin.userId}, data: {isActive: false}});
    await db.$disconnect();
  });

  it('saves the exact fulfillment total and returns three units one at a time without dust', async () => {
    const fx = await sale();
    expect(fx.fulfillment.costUsd?.toFixed(6)).toBe('1000.000000');
    expect(fx.fulfillment.unitCostUsd?.toFixed(6)).toBe('333.333333');
    expect(fx.fulfillment.costBasis).toBe('ACTUAL');
    await buy(fx.productId, 1, '600');
    const totals: string[] = [];
    for (let i = 0; i < 3; i++) {
      const returned = await post(fx);
      const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
      totals.push(item.costUsd!.toFixed(6));
      expect((await inventoryCostChecks(db, [fx.productId])).every(check => check.status === 'OK')).toBe(true);
      expect((await db.stockMovement.findUniqueOrThrow({where: {id: item.stockMovementId!}})).costUsd?.toFixed(6)).toBe(item.costUsd?.toFixed(6));
    }
    expect(totals).toEqual(['333.333333', '333.333333', '333.333334']);
    expect(await balance(fx.productId)).toEqual([4, '1600.000000', '400.000000']);
  });

  it('reverses the saved return cost after a later purchase and lets the last return consume the exact remaining cost', async () => {
    const fx = await sale();
    const first = await post(fx);
    await buy(fx.productId, 1, '600');
    const reversed = await SalesReturnReversalsService.reverse(first.id, {reason, cashRefundRecovered: true}, admin, context, scope);
    const mirror = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: reversed.id}});
    expect(mirror.costUsd?.toFixed(6)).toBe('-333.333333');
    expect(await balance(fx.productId)).toEqual([1, '600.000000', '600.000000']);
    await post(fx, 3);
    expect(await balance(fx.productId)).toEqual([4, '1600.000000', '400.000000']);
  });

  it('restores the full saved fulfillment total instead of the later average', async () => {
    const fx = await sale();
    await buy(fx.productId, 1, '600');
    await SalesOrderInventoryService.restoreStock(fx.orderId, {fulfillmentIds: [fx.fulfillment.id], reason}, admin, context);
    expect(await balance(fx.productId)).toEqual([4, '1600.000000', '400.000000']);
    const restored = await db.stockMovement.findFirstOrThrow({where: {productId: fx.productId, movementType: 'SALE_CANCEL_RESTORE'}});
    expect(restored.costUsd?.toFixed(6)).toBe('1000.000000');
  });

  it('marks old null-cost history as estimated and saves the current value share', async () => {
    const fx = await sale();
    await db.salesOrderStockFulfillment.update({where: {id: fx.fulfillment.id}, data: {costUsd: null, unitCostUsd: null, costBasis: null, createdAt: new Date('2000-01-01')}});
    await buy(fx.productId, 1, '600');
    const returned = await post(fx);
    const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
    expect(item.costUsd?.toFixed(6)).toBe('600.000000');
    expect(item.costBasis).toBe('ESTIMATED');
    expect(await balance(fx.productId)).toEqual([2, '1200.000000', '600.000000']);
  });

  it('voids receiving at its incoming saved total after the average changes', async () => {
    const fx = await sale();
    await buy(fx.productId, 1, '600');
    const received = await runFinancialTransaction(tx => postSupplierReceiving({supplier: null, referenceNumber: null, note: null,
      receivedOn: todayInBusinessTimezone(), items: [{productId: fx.productId, quantity: 2}], userId: admin.userId}, tx, scope));
    await buy(fx.productId, 1, '900');
    await SupplierReceivingsService.void(received.receivingId, {reason}, admin, context);
    expect(await balance(fx.productId)).toEqual([2, '1500.000000', '750.000000']);
    const movement = await db.stockMovement.findFirstOrThrow({where: {productId: fx.productId, movementType: 'PURCHASE_RECEIPT_REVERSAL'}});
    expect(movement.costUsd?.toFixed(6)).toBe('-1200.000000');
  });

  it('cancellation restores the full fulfillment cost in the caller transaction', async () => {
    const fx = await sale();
    await buy(fx.productId, 1, '600');
    await runFinancialTransaction(tx => SalesOrderInventoryService.restoreAllActiveInTransaction(fx.orderId, reason, admin, context, tx));
    expect(await balance(fx.productId)).toEqual([4, '1600.000000', '400.000000']);
  });

  it('saves an estimated reversal cost when the original return is old null-cost history', async () => {
    const fx = await sale();
    const first = await post(fx);
    await db.salesReturnItem.updateMany({where: {salesReturnId: first.id}, data: {costUsd: null, unitCostUsd: null, costBasis: null, createdAt: new Date('2000-01-01')}});
    const reversed = await SalesReturnReversalsService.reverse(first.id, {reason, cashRefundRecovered: true}, admin, context, scope);
    const mirror = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: reversed.id}});
    expect(mirror.costUsd?.toFixed(6)).toBe('-333.333333');
    expect(mirror.costBasis).toBe('ESTIMATED');
    expect(await balance(fx.productId)).toEqual([0, '0.000000', null]);
  });

  it.each(['DAMAGED', 'QUARANTINE'])('%s records a loss without stock, recovers once, and reverses recovered stock at its saved cost', async disposition => {
    const fx = await sale(1, '100');
    const returned = await post(fx, 1, disposition);
    const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
    expect(item.damagedLossUsd.toFixed(6)).toBe('100.000000');
    expect(item.stockMovementId).toBeNull();
    expect(await balance(fx.productId)).toEqual([0, '0.000000', null]);
    const {app} = await import('../../../app.js');
    const recover = () => request(app).post(`/api/v1/sales-returns/${returned.id}/items/${item.id}/return-to-stock`)
      .set('Authorization', 'Bearer ' + jwt.sign(admin, process.env.JWT_SECRET!)).set('X-Branch-Scope', branchId).send({reason});
    expect((await recover()).status).toBe(201);
    const recovered = await db.salesReturnItem.findUniqueOrThrow({where: {id: item.id}});
    expect(recovered.damagedLossUsd.toFixed(6)).toBe('0.000000');
    expect(recovered.recoveredById).toBe(admin.userId);
    expect(recovered.recoveryReason).toBe(reason);
    expect(recovered.recoveryStockMovementId).toBeTruthy();
    expect(await balance(fx.productId)).toEqual([1, '100.000000', '100.000000']);
    expect((await recover()).status).toBe(409);
    expect(await balance(fx.productId)).toEqual([1, '100.000000', '100.000000']);
    const reversed = await SalesReturnReversalsService.reverse(returned.id, {reason, cashRefundRecovered: true}, admin, context, scope);
    expect(await balance(fx.productId)).toEqual([0, '0.000000', null]);
    const mirror = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: reversed.id}});
    expect(mirror.costUsd?.toFixed(6)).toBe('-100.000000');
    expect(mirror.damagedLossUsd.toFixed(6)).toBe('0.000000');
  }, 90000);

  it('reverses an unrecovered damaged-return loss without adding or removing stock', async () => {
    const fx = await sale(1, '100');
    const returned = await post(fx, 1, 'DAMAGED');
    const reversed = await SalesReturnReversalsService.reverse(returned.id, {reason, cashRefundRecovered: true}, admin, context, scope);
    const mirror = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: reversed.id}});
    expect(mirror.damagedLossUsd.toFixed(6)).toBe('-100.000000');
    expect(await balance(fx.productId)).toEqual([0, '0.000000', null]);
  });

  it('refuses recovery for a demoted admin using a stale token, and needs no typed reason', async () => {
    const fx = await sale(1, '100');
    const returned = await post(fx, 1, 'DAMAGED');
    const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
    const {app} = await import('../../../app.js');
    const path = `/api/v1/sales-returns/${returned.id}/items/${item.id}/return-to-stock`;
    const token = jwt.sign(admin, process.env.JWT_SECRET!);
    const recover = (body: object) => request(app).post(path).set('Authorization', 'Bearer ' + token).set('X-Branch-Scope', branchId).send(body);
    await db.user.update({where: {id: admin.userId}, data: {role: 'EMPLOYEE'}});
    try { expect((await recover({reason})).status).toBe(403); }
    finally { await db.user.update({where: {id: admin.userId}, data: {role: 'ADMIN'}}); }
    expect(await balance(fx.productId)).toEqual([0, '0.000000', null]);
    expect((await db.salesReturnItem.findUniqueOrThrow({where: {id: item.id}})).recoveredAt).toBeNull();
    expect((await recover({})).status).toBe(201);
    const recovered = await db.salesReturnItem.findUniqueOrThrow({where: {id: item.id}});
    expect(recovered.recoveredAt).not.toBeNull();
    expect(recovered.recoveryReason).toBeTruthy();
  }, 90000);

  it('allows only one concurrent recovery and refuses recovery of a reversed return', async () => {
    const fx = await sale(1, '100');
    const returned = await post(fx, 1, 'DAMAGED');
    const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
    const {app} = await import('../../../app.js');
    const path = `/api/v1/sales-returns/${returned.id}/items/${item.id}/return-to-stock`;
    const recover = () => request(app).post(path).set('Authorization', 'Bearer ' + jwt.sign(admin, process.env.JWT_SECRET!))
      .set('X-Branch-Scope', branchId).send({reason});
    expect((await Promise.all([recover(), recover()])).map(row => row.status).sort()).toEqual([201, 409]);
    expect(await balance(fx.productId)).toEqual([1, '100.000000', '100.000000']);
    await SalesReturnReversalsService.reverse(returned.id, {reason, cashRefundRecovered: true}, admin, context, scope);
    expect((await recover()).status).toBe(409);
    expect(await db.stockMovement.count({where: {referenceType: 'DAMAGED_RETURN_RECOVERY', referenceId: item.id}})).toBe(1);
  }, 90000);

  it('keeps reported saved COGS unchanged after a purchase, subtracts returned totals and labels estimates', async () => {
    const fx = await sale();
    const row = async () => (await loadErpReport('profit', period(), scope)).rows.find((row: any) => row.productId === fx.productId) as any;
    expect(await row()).toMatchObject({costOfGoods: '1000.00', grossProfit: '500.00', costBasis: 'ACTUAL', estimatedLineCount: 0});
    await buy(fx.productId, 1, '600');
    expect(await row()).toMatchObject({costOfGoods: '1000.00', grossProfit: '500.00'});
    await post(fx);
    expect(await row()).toMatchObject({costOfGoods: '666.67', grossProfit: '333.33', costBasis: 'ACTUAL'});
    await db.salesOrderStockFulfillment.update({where: {id: fx.fulfillment.id}, data: {costUsd: null, unitCostUsd: null, costBasis: null, createdAt: new Date('2000-01-01')}});
    expect(await row()).toMatchObject({costBasis: 'MIXED', estimatedLineCount: 1, estimatedSalesValue: '1500.00'});
  });

  it('shows damage separately from COGS and clears the outstanding loss after recovery', async () => {
    const fx = await sale(1, '100');
    const before = await loadErpReport('profit', period(), scope) as any;
    const returned = await post(fx, 1, 'DAMAGED');
    const report = await loadErpReport('profit', period(), scope) as any;
    expect(report.rows.find((row: any) => row.productId === fx.productId)).toMatchObject({costOfGoods: '0.00', grossProfit: '0.00'});
    expect(new Decimal(report.losses.totalLossUsd).minus(before.losses.totalLossUsd).toFixed(2)).toBe('100.00');
    expect(report.losses.rows.find((row: any) => row.productId === fx.productId)).toMatchObject({kind: 'DAMAGED_RETURN_LOSS', amountUsd: '100.00'});
    const {DamagedReturnRecoveryService} = await import('./damaged-return-recovery.service.js');
    const item = await db.salesReturnItem.findFirstOrThrow({where: {salesReturnId: returned.id}});
    await DamagedReturnRecoveryService.recover(returned.id, item.id, reason, admin, context, scope);
    const recovered = await loadErpReport('profit', period(), scope) as any;
    expect(recovered.losses.totalLossUsd).toBe(before.losses.totalLossUsd);
  });

  it('includes LBP stock, unassigned and transit in USD valuation without using last price', async () => {
    const fx = await sale(1, '100');
    await db.product.update({where: {id: fx.productId}, data: {priceCurrency: 'LBP', costPrice: '8950000'}});
    await buy(fx.productId, 3, '1000');
    const destination = randomUUID();
    await db.branch.create({data: {id: destination, code: destination, name: destination, createdById: admin.userId}});
    const transfer = await StockTransfersService.create({fromBranchId: branchId, toBranchId: destination,
      items: [{productId: fx.productId, quantity: 1}], idempotencyKey: randomUUID()}, admin, scope);
    await StockTransfersService.send(transfer.id, admin, scope);
    await runFinancialTransaction(async tx => {
      await BranchStockService.change(tx, {productId: fx.productId, branchId, quantityChange: -1,
        valuation: {kind: 'LOCATION'}, movementType: 'TRANSFER_OUT', userId: admin.userId, reason});
      await BranchStockService.change(tx, {productId: fx.productId, branchId: null, quantityChange: 1,
        valuation: {kind: 'LOCATION'}, movementType: 'UNASSIGNED_ADD', userId: admin.userId, reason});
    });
    const report = await loadErpReport('inventory-valuation', period(), {mode: 'all', branchIds: [branchId, destination], includeUnassigned: true}) as any;
    expect(report.rows.find((row: any) => row.productId === fx.productId && row.location === 'BRANCH')).toMatchObject({onHand: 1, unitCost: '333.33', stockValue: '333.33', costBasis: 'ACTUAL'});
    expect(report.rows.find((row: any) => row.productId === fx.productId && row.location === 'UNASSIGNED')).toMatchObject({stockValue: '333.33'});
    expect(report.inTransit.find((row: any) => row.productId === fx.productId)).toMatchObject({quantity: 1, stockValue: '333.33'});
  });

  it('shows current debt after payment while keeping owed-at-sale unchanged and unlinked sales at zero', async () => {
    const fx = await sale(1, '100'), customerId = randomUUID(), debtId = randomUUID();
    await db.customer.create({data: {id: customerId, branchId, name: 'Made-up current debt customer', phone: customerId, createdBy: admin.userId}});
    await db.debt.create({data: {id: debtId, branchId, customerId, originalAmount: '500', baseOriginalAmount: '500',
      description: reason, dueDate: businessDateToPrisma(todayInBusinessTimezone()), createdById: admin.userId}});
    await db.salesOrder.update({where: {id: fx.orderId}, data: {customerId, debtId, settlement: 'DEBT', paidAmount: '0', basePaidAmount: '0', remainingAmount: '500', baseRemainingAmount: '500', paymentStatus: 'UNPAID'}});
    const row = async () => (await loadErpReport('sales-by-customer', period(), scope)).rows.find((row: any) => row.customer.id === customerId) as any;
    expect(await row()).toMatchObject({paid: '0.00', stillOwed: '500.00', owedNow: '500.00'});
    await DebtsService.recordDebtPayment(debtId, {amount: '100', paymentDate: todayInBusinessTimezone()}, admin, scope);
    expect(await row()).toMatchObject({paid: '0.00', stillOwed: '500.00', owedNow: '400.00'});
    const report = await loadErpReport('sales-by-customer', period(), scope) as any;
    expect(report.rows.find((row: any) => row.customer.id === null).owedNow).toBe('0.00');
    await post(fx);
    expect(await row()).toMatchObject({paid: '0.00', stillOwed: '500.00', owedNow: '0.00'});
  });

  it('deducts existing credit applications from current linked debt without changing sale snapshots', async () => {
    const fx = await sale(1, '100'), source = await sale(1, '100'), customerId = randomUUID(), debtId = randomUUID();
    await db.customer.create({data: {id: customerId, branchId, name: 'Credit report fixture', phone: customerId, createdBy: admin.userId}});
    await db.debt.create({data: {id: debtId, branchId, customerId, originalAmount: '500', baseOriginalAmount: '500',
      description: reason, dueDate: businessDateToPrisma(todayInBusinessTimezone()), createdById: admin.userId}});
    await db.salesOrder.update({where: {id: fx.orderId}, data: {customerId, debtId, settlement: 'DEBT', paidAmount: '0', basePaidAmount: '0', remainingAmount: '500', baseRemainingAmount: '500', paymentStatus: 'UNPAID'}});
    await db.salesOrder.update({where: {id: source.orderId}, data: {customerId}});
    const returned = await SalesReturnsService.create(source.orderId, returnSalesOrderSchema.parse({idempotencyKey: randomUUID(),
      items: [{salesOrderItemId: source.itemId, quantity: 1, stockDisposition: 'SELLABLE'}], refundMethod: 'STORE_CREDIT', reason}), admin, context, scope);
    const credit = await db.customerCredit.findUniqueOrThrow({where: {salesReturnId: returned.id}});
    // This ledger model exists, but there is no credit-application API to call.
    // Seed its authoritative row to verify the report can read existing applications.
    await db.customerCreditApplication.create({data: {customerCreditId: credit.id, customerId, salesOrderId: fx.orderId, debtId,
      amount: '50', baseAmount: '50', exchangeRate: '1', idempotencyKey: randomUUID(), requestFingerprint: randomUUID(),
      appliedById: admin.userId, appliedByName: 'Test admin', appliedByUsername: admin.userId, reason}});
    const report = await loadErpReport('sales-by-customer', period(), scope) as any;
    expect(report.rows.find((row: any) => row.customer.id === customerId)).toMatchObject({paid: '500.00', stillOwed: '500.00', owedNow: '450.00'});
  });

  it('reads current linked installment balances after allocations and excludes voided payments', async () => {
    const fx = await sale(1, '100'), customerId = randomUUID(), planId = randomUUID();
    const today = businessDateToPrisma(todayInBusinessTimezone());
    await db.customer.create({data: {id: customerId, branchId, name: 'Plan current-debt fixture', phone: customerId, createdBy: admin.userId}});
    await db.installmentPlan.create({data: {id: planId, branchId, customerId, description: reason, totalAmount: '500', baseTotalAmount: '500',
      startDate: today, installmentCount: 2, createdById: admin.userId,
      installments: {create: [1, 2].map(installmentNumber => ({installmentNumber, dueDate: today, amountDue: '250', baseAmountDue: '250'}))}}});
    await db.salesOrder.update({where: {id: fx.orderId}, data: {customerId, installmentPlanId: planId, settlement: 'INSTALLMENT',
      paidAmount: '0', basePaidAmount: '0', remainingAmount: '500', baseRemainingAmount: '500', paymentStatus: 'UNPAID'}});
    await InstallmentPlansService.recordPlanPayment(planId, {amount: '100', paymentDate: todayInBusinessTimezone(), paymentMethod: 'CASH'}, admin, scope);
    const row = async () => (await loadErpReport('sales-by-customer', period(), scope)).rows.find((row: any) => row.customer.id === customerId) as any;
    expect(await row()).toMatchObject({stillOwed: '500.00', owedNow: '400.00'});
    const allocation = await db.paymentAllocation.findFirstOrThrow({where: {installment: {installmentPlanId: planId}}});
    await db.payment.update({where: {id: allocation.paymentId}, data: {voidedAt: new Date(), voidedById: admin.userId, voidReason: reason}});
    expect(await row()).toMatchObject({stillOwed: '500.00', owedNow: '500.00'});
  });

  it.each(['EMPLOYEE', 'ACCOUNTANT', 'DEMOTED_ADMIN'])('never returns cost fields over real HTTP to %s', async role => {
    const fx = await sale(1, '100');
    const returned = await post(fx);
    const readerId = randomUUID();
    const currentRole = role === 'ACCOUNTANT' ? 'ACCOUNTANT' : 'EMPLOYEE';
    await db.user.create({data: {id: readerId, username: readerId, password: 'unused', fullName: role, role: currentRole}});
    await db.userBranchAccess.create({data: {userId: readerId, branchId, grantedById: admin.userId}});
    const token = jwt.sign({userId: readerId, role: role === 'DEMOTED_ADMIN' ? 'ADMIN' : role}, process.env.JWT_SECRET!);
    const {app} = await import('../../../app.js');
    const hidden = new Set(['costPrice', 'averageCostUsd', 'inventoryValueUsd', 'unitCostUsd', 'costUsd', 'damagedLossUsd', 'costBasis', 'costStartingValueUsd', 'valuedQuantity']);
    function verify(value: unknown, path = '') {
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) {
        expect(hidden.has(key), path + '.' + key).toBe(false);
        verify(child, path + '.' + key);
      }
    }
    for (const path of [`/api/v1/products/${fx.productId}`, `/api/v1/products/${fx.productId}/inventory`,
      `/api/v1/inventory/movements?productId=${fx.productId}`, `/api/v1/sales-orders/${fx.orderId}`, `/api/v1/sales-returns/${returned.id}`]) {
      const response = await request(app).get(path).set('Authorization', 'Bearer ' + token).set('X-Branch-Scope', branchId);
      expect(response.status, path).toBe(200);
      verify(response.body);
    }
    for (const path of ['/api/v1/reports/sales/profit', '/api/v1/reports/sales/profit/export.csv', '/api/v1/reports/inventory/valuation', '/api/v1/sync/changes']) {
      const response = await request(app).get(path).set('Authorization', 'Bearer ' + token).set('X-Branch-Scope', branchId);
      expect(response.status, path).toBe(403);
      verify(response.body);
    }
  }, 90000);

  it('gives admins exact USD value and average without changing the last purchase price', async () => {
    const fx = await sale(1, '100');
    await buy(fx.productId, 3, '1000');
    const {app} = await import('../../../app.js');
    const response = await request(app).get(`/api/v1/products/${fx.productId}`).set('Authorization', 'Bearer ' + jwt.sign(admin, process.env.JWT_SECRET!))
      .set('X-Branch-Scope', branchId);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({averageCostUsd: '333.333333', inventoryValueUsd: '1000.000000', valuedQuantity: 3, costBasis: 'ACTUAL'});
    const order = await request(app).get(`/api/v1/sales-orders/${fx.orderId}`).set('Authorization', 'Bearer ' + jwt.sign(admin, process.env.JWT_SECRET!))
      .set('X-Branch-Scope', branchId);
    expect(order.status).toBe(200);
    expect(order.body.data.items[0].stockFulfillments[0]).toHaveProperty('costUsd', '100');
  }, 90000);
});
