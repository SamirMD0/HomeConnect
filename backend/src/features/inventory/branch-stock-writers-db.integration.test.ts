import { assertPhase2aDatabase, retirePhase2aBranches } from '../../test/phase2a-database';
import bcrypt from 'bcrypt';
import { ProductsService } from '../service/products/products.service';
import { SalesOrdersService } from '../sales/sales-orders/sales-orders.service';
import { InventoryRepository } from './inventory.repository';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ReturnPolicyFixture, daysAgo } from '../../test/return-policy-fixture';
import { CustomerBranchTransferService } from '../customers/customer-branch-transfer.service';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { SalesOrderInventoryService } from '../sales/sales-orders/sales-order-inventory.service';
import { SalesReturnRequestsService } from '../sales/returns/sales-return-requests.service';
import { SalesReturnReversalsService } from '../sales/returns/sales-return-reversals.service';
import { BranchStockService } from './branch-stock.service';
import { SupplierReceivingsService } from './receiving/supplier-receivings.service';
import { ProductImportService } from '../service/products/product-import.service';
import { SupplierPurchasesService } from '../suppliers/purchases/supplier-purchases.service';
import { fundTestCustody } from '../../test/treasury-cleanup';

const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient();
afterAll(async () => { try { await retirePhase2aBranches(db, [fx.admin.userId]); } finally { await db.$disconnect(); } });
const fx = new ReturnPolicyFixture(db);
const a = randomUUID(), b = randomUUID();
const scope = (branchId: string) => ({ mode: 'single' as const, branchIds: [branchId] });
const balance = async (id: string, branchId: string) => (await db.productBranchStock.findUnique({ where: { productId_branchId: { productId: id, branchId } } }))?.quantity ?? 0;

database('branch provenance through document stock writers', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
    await db.user.create({ data: { id: fx.admin.userId, username: fx.admin.userId, password: 'unused', fullName: 'Document fixture admin', role: 'ADMIN' } });
    await db.branch.createMany({ data: [a, b].map((id) => ({ id, code: id, name: `Document branch ${id}`, createdById: fx.admin.userId })) });
    // Phase 3A: cash refunds now leave the processing user's custody, so give the fixture admin synthetic cash in both branches.
    for (const branchId of [a, b]) await fundTestCustody({ branchId, userId: fx.admin.userId, amount: '100000' });
    await db.businessSettings.upsert({ where: { id: 'primary' }, create: { id: 'primary', returnWindowDays: 14 }, update: {} });
  }, 30_000);

  async function sale(legacy = false, existingProductId?: string) {
    const productId = existingProductId ?? randomUUID(), orderId = randomUUID(), itemId = randomUUID();
    if (!existingProductId) await db.product.create({ data: { id: productId, sku: productId, name: 'Made-up document product', model: 'P2A', trackStock: true, createdById: fx.admin.userId } });
    if (!legacy && !existingProductId) {
      await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId, branchId: a, quantity: 2, userId: fx.admin.userId, reason: 'Fixture opening A' }));
      await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId, branchId: b, quantity: 13, userId: fx.admin.userId, reason: 'Fixture opening B' }));
    }
    const customer = await db.customer.create({ data: { branchId: a, name: 'Made-up moved customer', phone: randomUUID(), createdBy: fx.admin.userId } });
    await db.salesOrder.create({ data: { id: orderId, branchId: a, customerId: customer.id, orderNumber: orderId, salesChannel: 'SHOP_DIRECT', orderDate: daysAgo(0), deliveredAt: daysAgo(0), fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID', itemsSubtotal: '100', totalAmount: '100', paidAmount: '100', remainingAmount: '0', baseSubtotal: '100', baseTotalAmount: '100', basePaidAmount: '100', baseRemainingAmount: '0', createdById: fx.admin.userId } });
    await db.salesOrderItem.create({ data: { id: itemId, salesOrderId: orderId, productId, productNameSnapshot: 'Made-up document product', quantity: 1, unitPrice: '100', lineTotal: '100', baseUnitPrice: '100', baseLineTotal: '100', taxRateSnapshot: '0', taxCodeSnapshot: 'ZERO', unitPriceExVat: '100', vatAmount: '0', lineTotalIncVat: '100' } });
    if (legacy) {
      const movement = await db.stockMovement.create({ data: { productId, movementType: 'SALE_FULFILLMENT', quantityChange: -1, quantityBefore: 1, quantityAfter: 0, reason: 'Legacy deduction', createdById: fx.admin.userId } });
      await db.salesOrderStockFulfillment.create({ data: { salesOrderId: orderId, salesOrderItemId: itemId, productId, quantity: 1, stockMovementId: movement.id, createdById: fx.admin.userId, createdAt: new Date('2000-01-01') } });
    } else {
      expect(await InventoryRepository.salesOrderIdsAwaitingStockDeduction(scope(a))).toContain(orderId);
      expect(await InventoryRepository.salesOrderIdsAwaitingStockDeduction(scope(b))).not.toContain(orderId);
      await SalesOrderInventoryService.deductStock(orderId, { itemIds: [itemId] }, fx.admin, { branchScope: scope(a) });
      expect(await InventoryRepository.salesOrderIdsAwaitingStockDeduction(scope(a))).not.toContain(orderId);
    }
    const fulfillment = await db.salesOrderStockFulfillment.findFirstOrThrow({ where: { salesOrderId: orderId } });
    return { productId, orderId, itemId, customerId: customer.id, fulfillmentId: fulfillment.id };
  }

  it('manual restore uses the deduction branch after a real customer branch transfer', async () => {
    const sold = await sale();
    await CustomerBranchTransferService.transfer({ customerId: sold.customerId, toBranchId: b, actor: fx.admin });
    await SalesOrderInventoryService.restoreStock(sold.orderId, { fulfillmentIds: [sold.fulfillmentId], reason: 'Put it back' }, fx.admin, { branchScope: scope(b) });
    expect(await balance(sold.productId, a)).toBe(2); expect(await balance(sold.productId, b)).toBe(13);
  });

  it('sellable return and its reversal use the original deduction branch after transfer', async () => {
    const sold = await sale();
    await CustomerBranchTransferService.transfer({ customerId: sold.customerId, toBranchId: b, actor: fx.admin });
    const posted = await SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId), fx.admin, { branchScope: scope(b) }, scope(b));
    if (posted.outcome !== 'POSTED') throw new Error('Expected posted return');
    expect(await balance(sold.productId, a)).toBe(2); expect(await balance(sold.productId, b)).toBe(13);
    await SalesReturnReversalsService.reverse(posted.salesReturn.id, { reason: 'Undo fixture return', cashRefundRecovered: true }, fx.admin, { branchScope: scope(b) }, scope(b));
    expect(await balance(sold.productId, a)).toBe(1); expect(await balance(sold.productId, b)).toBe(13);
  });

  it('legacy null deduction returns to the handling branch and reverses that return movement', async () => {
    const sold = await sale(true);
    const posted = await SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId), fx.admin, { branchScope: scope(a) }, scope(a));
    if (posted.outcome !== 'POSTED') throw new Error('Expected posted return');
    expect((await db.product.findUniqueOrThrow({ where: { id: sold.productId } })).unassignedQuantity).toBe(0);
    expect(await balance(sold.productId, a)).toBe(1);
    await SalesReturnReversalsService.reverse(posted.salesReturn.id, { reason: 'Undo legacy return', cashRefundRecovered: true }, fx.admin, { branchScope: scope(a) }, scope(a));
    expect((await db.product.findUniqueOrThrow({ where: { id: sold.productId } })).unassignedQuantity).toBe(0);
  });

  it('receives into an empty unopened branch, opens it, and voids from that original location', async () => {
    const productId = randomUUID();
    await db.product.create({ data: { id: productId, sku: productId, name: 'Made-up receiving product', model: 'P2A', trackStock: true, createdById: fx.admin.userId } });
    const document = await SupplierReceivingsService.create({ items: [{ productId, quantity: 4 }], receivedOn: todayInBusinessTimezone(), idempotencyKey: randomUUID() }, fx.admin, scope(a));
    expect(await balance(productId, a)).toBe(4); expect(await balance(productId, b)).toBe(0);
    expect((await db.productBranchStock.findUniqueOrThrow({ where: { productId_branchId: { productId, branchId: a } } })).openedAt).not.toBeNull();
    await SupplierReceivingsService.void(document.id, { reason: 'Fixture void' }, fx.admin, { branchScope: scope(a) });
    expect(await balance(productId, a)).toBe(0);
  });

  it('imports stock and commits its opening in just the selected branch', async () => {
    const code = `P2A-${randomUUID()}`;
    const draft = await ProductImportService.createDraft({ fileName: 'made-up.csv', sourceSystem: code, brand: 'P2A', csvText: `Family:,TEST,Code,Description,Qty,,,${code},Made-up branch product,3,0,0` }, fx.admin);
    await ProductImportService.updateDraft(draft.id, { categoryMappings: { 'row:1': null } }, fx.admin);
    await ProductImportService.commit(draft.id, { decisions: [] }, fx.admin, { branchScope: scope(a) });
    const identifier = await db.productExternalIdentifier.findFirstOrThrow({ where: { sourceSystem: code.toLowerCase() } });
    expect(await balance(identifier.productId, a)).toBe(3); expect(await balance(identifier.productId, b)).toBe(0);
  });

  it('quick-add purchase receives only into its supplier document branch', async () => {
    const supplier = await db.supplier.create({ data: { name: `Made-up supplier ${randomUUID()}`, phone: randomUUID(), branchId: a, createdById: fx.admin.userId } });
    const rate = await db.taxRate.create({ data: { code: randomUUID(), name: 'Fixture zero tax', nameAr: 'ضريبة اختبار', ratePercent: '0', effectiveFrom: daysAgo(365), createdById: fx.admin.userId } });
    const profile = await db.taxProfile.create({ data: { code: randomUUID(), name: 'Fixture profile', nameAr: 'اختبار', taxRateId: rate.id } });
    await SupplierPurchasesService.create(supplier.id, { currency: 'USD', transactionDate: todayInBusinessTimezone(), description: 'Made-up purchase', receiveStock: true, idempotencyKey: randomUUID(), lines: [{ kind: 'NEW_PRODUCT', name: 'Made-up purchase product', model: randomUUID(), quantity: 2, unitPrice: '5', taxProfileId: profile.id }] }, fx.admin, {}, scope(a));
    const receiving = await db.supplierReceiving.findFirstOrThrow({ where: { supplierId: supplier.id }, include: { items: true } });
    expect(await balance(receiving.items[0].productId, a)).toBe(2); expect(await balance(receiving.items[0].productId, b)).toBe(0);
  });

  it('batch opening counts belong to one branch and a repeated batch adds nothing', async () => {
    const id = randomUUID();
    await db.product.create({ data: { id, sku: id, name: 'Made-up batch product', model: 'P2A', createdById: fx.admin.userId } });
    const { InventoryService } = await import('./inventory.service.js');
    const input = { items: [{ productId: id, openingCount: 3 }] };
    await InventoryService.batchVerifyOpeningCount(input, fx.admin, { branchScope: scope(a) });
    await InventoryService.batchVerifyOpeningCount(input, fx.admin, { branchScope: scope(a) });
    expect(await balance(id, a)).toBe(3); expect(await balance(id, b)).toBe(0);
  });
  it('deducts two actual concurrent sales of the last A unit only once, keeping B=13', async () => {
    const sold = await sale();
    const attempts = await Promise.allSettled([sale(false, sold.productId), sale(false, sold.productId)]);
    expect(attempts.filter(row => row.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter(row => row.status === 'rejected')).toHaveLength(1);
    expect(await balance(sold.productId, a)).toBe(0); expect(await balance(sold.productId, b)).toBe(13);
  });

  it.each([false, true])('cancels every active fulfillment at its original location (legacy=%s)', async legacy => {
    const sold = await sale(legacy);
    await CustomerBranchTransferService.transfer({ customerId: sold.customerId, toBranchId: b, actor: fx.admin });
    // An undelivered, unpaid fixture is eligible for the existing cancel policy.
    await db.salesOrder.update({ where: { id: sold.orderId }, data: { fulfillmentStatus: 'CONFIRMED', deliveredAt: null, paymentStatus: 'UNPAID', paidAmount: '0', remainingAmount: '100', basePaidAmount: '0', baseRemainingAmount: '100' } });
    await SalesOrdersService.cancel(sold.orderId, {}, fx.admin, { branchScope: scope(b) });
    const product = await db.product.findUniqueOrThrow({ where: { id: sold.productId } });
    expect(product.unassignedQuantity).toBe(0);
    expect(await balance(sold.productId, a)).toBe(legacy ? 0 : 2); expect(await balance(sold.productId, b)).toBe(legacy ? 1 : 13);
    expect(await db.salesOrderStockFulfillment.count({ where: { salesOrderId: sold.orderId, status: 'ACTIVE' } })).toBe(0);
  });

  it('restores an unmigrated legacy deduction into the selected current order branch', async () => {
    const sold = await sale(true);
    await CustomerBranchTransferService.transfer({ customerId: sold.customerId, toBranchId: b, actor: fx.admin });
    await SalesOrderInventoryService.restoreStock(sold.orderId, { fulfillmentIds: [sold.fulfillmentId], reason: 'Legacy undo' }, fx.admin, { branchScope: scope(b) });
    expect((await db.product.findUniqueOrThrow({ where: { id: sold.productId } })).unassignedQuantity).toBe(0);
    expect(await balance(sold.productId, b)).toBe(1);
  });

  it('keeps an employee return pending until approval, then returns to the original branch', async () => {
    const sold = await sale();
    await CustomerBranchTransferService.transfer({ customerId: sold.customerId, toBranchId: b, actor: fx.admin });
    const password = randomUUID(), employeeId = randomUUID();
    await db.user.create({ data: { id: employeeId, username: employeeId, password: await bcrypt.hash(password, 4), fullName: 'Made-up employee', role: 'EMPLOYEE' } });
    await db.userBranchAccess.create({ data: { userId: employeeId, branchId: b, grantedById: fx.admin.userId } });
    const requested = await SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId, { accountPassword: password }), { userId: employeeId, role: 'EMPLOYEE' }, { branchScope: scope(b) }, scope(b));
    if (requested.outcome !== 'REQUESTED') throw new Error('Employee return must await approval');
    expect(await balance(sold.productId, a)).toBe(1);
    const all = { mode: 'all' as const, branchIds: [b] };
    await expect(SalesReturnRequestsService.approve(requested.request.id, {}, fx.admin, { branchScope: all }, all)).rejects.toMatchObject({ code: 'BRANCH_SELECTION_REQUIRED' });
    expect(await balance(sold.productId, a)).toBe(1);
    await SalesReturnRequestsService.approve(requested.request.id, {}, fx.admin, { branchScope: scope(b) }, scope(b));
    expect(await balance(sold.productId, a)).toBe(2); expect(await balance(sold.productId, b)).toBe(13);
  });

  it('ignores resales in B when reversing an A return, but refuses after A has resold returned units', async () => {
    const sold = await sale();
    const returned = await SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId), fx.admin, { branchScope: scope(a) }, scope(a));
    if (returned.outcome !== 'POSTED') throw new Error('Expected return');
    await runFinancialTransaction(tx => BranchStockService.change(tx, { productId: sold.productId, branchId: b, quantityChange: -2, movementType: 'SALE_FULFILLMENT', userId: fx.admin.userId, reason: 'Other branch resale' }));
    await SalesReturnReversalsService.reverse(returned.salesReturn.id, { reason: 'Allowed despite B sale', cashRefundRecovered: true }, fx.admin, { branchScope: scope(a) }, scope(a));
    expect(await balance(sold.productId, a)).toBe(1); expect(await balance(sold.productId, b)).toBe(11);
    const other = await sale();
    const second = await SalesReturnRequestsService.submit(other.orderId, fx.input(other.itemId), fx.admin, { branchScope: scope(a) }, scope(a));
    if (second.outcome !== 'POSTED') throw new Error('Expected return');
    await runFinancialTransaction(tx => BranchStockService.change(tx, { productId: other.productId, branchId: a, quantityChange: -2, movementType: 'SALE_FULFILLMENT', userId: fx.admin.userId, reason: 'Same branch resale' }));
    await expect(SalesReturnReversalsService.reverse(second.salesReturn.id, { reason: 'Refused resale', cashRefundRecovered: true }, fx.admin, { branchScope: scope(a) }, scope(a))).rejects.toThrow(/sold again/);
  });

  it('refuses reversal of a legacy-sale return after its handling-branch unit was used', async () => {
    const sold = await sale(true);
    const returned = await SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId), fx.admin, { branchScope: scope(a) }, scope(a));
    if (returned.outcome !== 'POSTED') throw new Error('Expected return');
    await runFinancialTransaction(tx => BranchStockService.change(tx, { productId: sold.productId, branchId: a, quantityChange: -1, movementType: 'MANUAL_REMOVE', userId: fx.admin.userId, reason: 'Handling branch unit used' }));
    await expect(SalesReturnReversalsService.reverse(returned.salesReturn.id, { reason: 'No handling stock left', cashRefundRecovered: true }, fx.admin, { branchScope: scope(a) }, scope(a))).rejects.toThrow(/sold again/);
    expect(await balance(sold.productId, a)).toBe(0);
  });

  it('sells a migrated single-branch balance using its historical opening date, and rejects an unopened product', async () => {
    const id = randomUUID(), openedAt = daysAgo(40);
    await db.product.create({ data: { id, sku: id, name: 'Made-up migrated product', model: 'P2A', trackStock: true, stockQuantity: 14, valuedQuantity: 14, averageCostUsd: 0, createdById: fx.admin.userId } });
    await db.stockMovement.create({ data: { productId: id, movementType: 'OPENING_BALANCE', quantityChange: 14, quantityBefore: 0, quantityAfter: 14, createdAt: openedAt, createdById: fx.admin.userId, reason: 'Legacy opening retained' } });
    await db.productBranchStock.create({ data: { productId: id, branchId: a, quantity: 14, startingQuantity: 14, migrationAssigned: true, openedAt } });
    await sale(false, id);
    expect(await balance(id, a)).toBe(13);
    const unopened = randomUUID();
    await db.product.create({ data: { id: unopened, sku: unopened, name: 'Made-up unopened product', model: 'P2A', trackStock: true, createdById: fx.admin.userId } });
    // The helper asserts awaiting-deduction eligibility for normal open stock,
    // so exercise the actual gate directly on the order left by the helper.
    const order = await db.salesOrder.findFirstOrThrow({ where: { items: { some: { productId: id } } }, include: { items: true } });
    const item = order.items[0];
    await db.salesOrderItem.update({ where: { id: item.id }, data: { productId: unopened } });
    await expect(SalesOrderInventoryService.deductStock(order.id, { itemIds: [item.id] }, fx.admin, { branchScope: scope(a) })).rejects.toThrow(/verified opening count/);
  });

  it.each([4, 1])('voids a legacy null receipt only from its remaining unassigned stock (%s units)', async available => {
    const productId = randomUUID();
    await db.product.create({ data: { id: productId, sku: productId, name: 'Made-up legacy receipt', model: 'P2A', trackStock: true, stockQuantity: available, valuedQuantity: available, averageCostUsd: available ? 0 : null, unassignedQuantity: available, unassignedStartingQuantity: available, createdById: fx.admin.userId } });
    const original = await db.stockMovement.create({ data: { productId, movementType: 'PURCHASE_RECEIPT', quantityChange: 4, quantityBefore: 0, quantityAfter: 4, createdById: fx.admin.userId, reason: 'Legacy receipt' } });
    if (available < 4) await db.stockMovement.create({ data: { productId, movementType: 'MANUAL_REMOVE', quantityChange: available - 4, quantityBefore: 4, quantityAfter: available, createdById: fx.admin.userId, reason: 'Legacy stock used' } });
    const document = await db.supplierReceiving.create({ data: { branchId: a, receivedOn: todayInBusinessTimezone() + 'T00:00:00Z', receivedById: fx.admin.userId, items: { create: { productId, quantity: 4, stockMovementId: original.id } } } });
    if (available === 4) await SupplierReceivingsService.void(document.id, { reason: 'Legacy receipt undo' }, fx.admin, { branchScope: scope(a) });
    else await expect(SupplierReceivingsService.void(document.id, { reason: 'Not enough legacy stock' }, fx.admin, { branchScope: scope(a) })).rejects.toMatchObject({ code: 'REVERSAL_WOULD_GO_NEGATIVE' });
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).unassignedQuantity).toBe(available === 4 ? 0 : 1);
    expect(await balance(productId, a)).toBe(0); expect(await balance(productId, b)).toBe(0);
  });

  it.each(['OPENING', 'RECONCILE'] as const)('imports a merge with %s into A only and replays the committed import without changing stock', async inventoryAction => {
    const id = randomUUID(), code = `P2A-${randomUUID()}`;
    await db.product.create({ data: { id, sku: id, name: 'Made-up import merge', model: 'P2A', trackStock: true, createdById: fx.admin.userId } });
    await runFinancialTransaction(tx => BranchStockService.open(tx, { productId: id, branchId: b, quantity: 13, userId: fx.admin.userId, reason: 'B opening' }));
    if (inventoryAction === 'RECONCILE') await runFinancialTransaction(tx => BranchStockService.open(tx, { productId: id, branchId: a, quantity: 1, userId: fx.admin.userId, reason: 'A opening' }));
    const draft = await ProductImportService.createDraft({ fileName: 'made-up.csv', sourceSystem: code, brand: 'P2A', csvText: `Family:,TEST,Code,Description,Qty,,,${code},Made-up merge product,3,0,0` }, fx.admin);
    await ProductImportService.updateDraft(draft.id, { categoryMappings: { 'row:1': null } }, fx.admin);
    const input = { decisions: [{ rowNumber: 1, action: 'MERGE' as const, targetProductId: id, mergeFields: [], inventoryAction, expectedStock: {
      branchId: a, quantity: inventoryAction === 'RECONCILE' ? 1 : 0, counted: inventoryAction === 'RECONCILE', unassignedQuantity: 0,
    } }] };
    await ProductImportService.commit(draft.id, input, fx.admin, { branchScope: scope(a) });
    await ProductImportService.commit(draft.id, input, fx.admin, { branchScope: scope(a) });
    expect(await balance(id, a)).toBe(3); expect(await balance(id, b)).toBe(13);
    expect((await db.product.findUniqueOrThrow({ where: { id } })).stockQuantity).toBe(16);
  });

  it('creates a shared catalogue product at zero; stock can only enter through a branch opening or receiving', async () => {
    const product = await ProductsService.create({ name: 'Made-up empty catalogue product', model: randomUUID(), trackStock: true }, fx.admin, { branchScope: scope(a) });
    expect(product.stockQuantity).toBe(0);
    expect(await db.productBranchStock.count({ where: { productId: product.id } })).toBe(0);
    expect(await db.stockMovement.count({ where: { productId: product.id } })).toBe(0);
  });

  it('keeps All read-only for posted sellable returns and reversals, even with one branch in scope', async () => {
    const sold = await sale(), all = { mode: 'all' as const, branchIds: [a] };
    await expect(SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId), fx.admin, { branchScope: all }, all)).rejects.toMatchObject({ code: 'BRANCH_SELECTION_REQUIRED' });
    expect(await balance(sold.productId, a)).toBe(1);
    const returned = await SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId), fx.admin, { branchScope: scope(a) }, scope(a));
    if (returned.outcome !== 'POSTED') throw new Error('Expected return');
    await expect(SalesReturnReversalsService.reverse(returned.salesReturn.id, { reason: 'All cannot reverse', cashRefundRecovered: true }, fx.admin, { branchScope: all }, all)).rejects.toMatchObject({ code: 'BRANCH_SELECTION_REQUIRED' });
    expect(await balance(sold.productId, a)).toBe(2); expect(await balance(sold.productId, b)).toBe(13);
  });

  async function staff(role: 'ACCOUNTANT' | 'EMPLOYEE', branchIds = [a]) {
    const userId = randomUUID(), password = randomUUID();
    await db.user.create({ data: { id: userId, username: userId, password: await bcrypt.hash(password, 4), fullName: `Legacy ${role}`, role } });
    await db.userBranchAccess.createMany({ data: branchIds.map(branchId => ({ userId, branchId, grantedById: fx.admin.userId })) });
    for (const branchId of branchIds) await fundTestCustody({ branchId, userId, amount: '100000' });
    return { actor: { userId, role }, password };
  }

  it.each(['return', 'cancel', 'restore', 'void'] as const)('uses migrationAssigned evidence for old null %s, even after the customer moved', async operation => {
    const sold = await sale(true);
    const legacyOpening = await db.stockMovement.create({ data: { productId: sold.productId, movementType: 'OPENING_BALANCE', quantityChange: 1, quantityBefore: 0, quantityAfter: 1, reason: 'Old opening', createdById: fx.admin.userId, createdAt: daysAgo(40) } });
    const receipt = await db.stockMovement.create({ data: { productId: sold.productId, movementType: 'PURCHASE_RECEIPT', quantityChange: 4, quantityBefore: 0, quantityAfter: 4, reason: 'Old goods', createdById: fx.admin.userId } });
    await db.product.update({ where: { id: sold.productId }, data: { stockQuantity: 4, valuedQuantity: 4, averageCostUsd: 0 } });
    await db.productBranchStock.create({ data: { productId: sold.productId, branchId: a, quantity: 4, startingQuantity: 4, openedAt: legacyOpening.createdAt, migrationAssigned: true } });
    await CustomerBranchTransferService.transfer({ customerId: sold.customerId, toBranchId: b, actor: fx.admin });
    const original = await db.salesOrderStockFulfillment.findUniqueOrThrow({ where: { id: sold.fulfillmentId } });
    const before = await db.stockMovement.findUniqueOrThrow({ where: { id: original.stockMovementId } });
    if (operation === 'return') {
      const accountant = await staff('ACCOUNTANT', [a,b]);
      const result = await SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId, { accountPassword: accountant.password }), accountant.actor, { branchScope: scope(b) }, scope(b));
      expect(result.outcome).toBe('POSTED');
    } else if (operation === 'cancel') {
      await db.salesOrder.update({ where: { id: sold.orderId }, data: { fulfillmentStatus: 'CONFIRMED', deliveredAt: null, paymentStatus: 'UNPAID', paidAmount: '0', remainingAmount: '100', basePaidAmount: '0', baseRemainingAmount: '100' } });
      await SalesOrdersService.cancel(sold.orderId, {}, fx.admin, { branchScope: scope(b) });
    } else if (operation === 'restore') {
      await SalesOrderInventoryService.restoreStock(sold.orderId, { fulfillmentIds: [sold.fulfillmentId], reason: 'Legacy restore' }, fx.admin, { branchScope: scope(b) });
    } else {
      const receiving = await db.supplierReceiving.create({ data: { branchId: b, receivedOn: todayInBusinessTimezone() + 'T00:00:00Z', receivedById: fx.admin.userId, items: { create: { productId: sold.productId, quantity: 4, stockMovementId: receipt.id } } } });
      await SupplierReceivingsService.void(receiving.id, { reason: 'Legacy void' }, fx.admin, { branchScope: scope(b) });
    }
    expect(await balance(sold.productId, a)).toBe(operation === 'void' ? 0 : 5);
    expect(await balance(sold.productId, b)).toBe(0);
    expect((await db.product.findUniqueOrThrow({ where: { id: sold.productId } })).unassignedQuantity).toBe(0);
    expect(await db.stockMovement.findUniqueOrThrow({ where: { id: original.stockMovementId } })).toEqual(before);
  });

  it('lets an accountant return an unmigrated old sale to its handling branch, with no unassigned write', async () => {
    const sold = await sale(true), accountant = await staff('ACCOUNTANT');
    await expect(SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId, { accountPassword: accountant.password }), accountant.actor, { branchScope: scope(b) }, scope(b))).rejects.toThrow();
    const result = await SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId, { accountPassword: accountant.password }), accountant.actor, { branchScope: scope(a) }, scope(a));
    expect(result.outcome).toBe('POSTED'); expect(await balance(sold.productId, a)).toBe(1);
    expect((await db.product.findUniqueOrThrow({ where: { id: sold.productId } })).unassignedQuantity).toBe(0);
  });

  it('lets the approving admin put an employee legacy-sale return into its handling branch', async () => {
    const sold = await sale(true), employee = await staff('EMPLOYEE');
    const pending = await SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId, { accountPassword: employee.password }), employee.actor, { branchScope: scope(a) }, scope(a));
    if (pending.outcome !== 'REQUESTED') throw new Error('Expected approval');
    await SalesReturnRequestsService.approve(pending.request.id, {}, fx.admin, { branchScope: scope(a) }, scope(a));
    expect(await balance(sold.productId, a)).toBe(1); expect(await balance(sold.productId, b)).toBe(0);
  });

});
