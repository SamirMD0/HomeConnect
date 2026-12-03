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

const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient();
afterAll(() => db.$disconnect());
const fx = new ReturnPolicyFixture(db);
const a = randomUUID(), b = randomUUID();
const scope = (branchId: string) => ({ mode: 'single' as const, branchIds: [branchId] });
const balance = async (id: string, branchId: string) => (await db.productBranchStock.findUnique({ where: { productId_branchId: { productId: id, branchId } } }))?.quantity ?? 0;

database('branch provenance through document stock writers', () => {
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL!);
    expect(['localhost', '127.0.0.1']).toContain(url.hostname); expect(url.pathname).toBe('/homeconnect_test_phase2a');
    await db.user.create({ data: { id: fx.admin.userId, username: fx.admin.userId, password: 'unused', fullName: 'Document fixture admin', role: 'ADMIN' } });
    await db.branch.createMany({ data: [a, b].map((id) => ({ id, code: id, name: `Document branch ${id}`, createdById: fx.admin.userId })) });
    await db.businessSettings.upsert({ where: { id: 'primary' }, create: { id: 'primary', returnWindowDays: 14 }, update: {} });
  }, 30_000);

  async function sale(legacy = false) {
    const productId = randomUUID(), orderId = randomUUID(), itemId = randomUUID();
    await db.product.create({ data: { id: productId, sku: productId, name: 'Made-up document product', model: 'P2A', trackStock: true, createdById: fx.admin.userId } });
    if (!legacy) {
      await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId, branchId: a, quantity: 2, userId: fx.admin.userId, reason: 'Fixture opening A' }));
      await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId, branchId: b, quantity: 13, userId: fx.admin.userId, reason: 'Fixture opening B' }));
    }
    const customer = await db.customer.create({ data: { branchId: a, name: 'Made-up moved customer', phone: randomUUID(), createdBy: fx.admin.userId } });
    await db.salesOrder.create({ data: { id: orderId, branchId: a, customerId: customer.id, orderNumber: orderId, salesChannel: 'SHOP_DIRECT', orderDate: daysAgo(0), deliveredAt: daysAgo(0), fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID', itemsSubtotal: '100', totalAmount: '100', paidAmount: '100', remainingAmount: '0', baseSubtotal: '100', baseTotalAmount: '100', basePaidAmount: '100', baseRemainingAmount: '0', createdById: fx.admin.userId } });
    await db.salesOrderItem.create({ data: { id: itemId, salesOrderId: orderId, productId, productNameSnapshot: 'Made-up document product', quantity: 1, unitPrice: '100', lineTotal: '100', baseUnitPrice: '100', baseLineTotal: '100', taxRateSnapshot: '0', taxCodeSnapshot: 'ZERO', unitPriceExVat: '100', vatAmount: '0', lineTotalIncVat: '100' } });
    if (legacy) {
      const movement = await db.stockMovement.create({ data: { productId, movementType: 'SALE_FULFILLMENT', quantityChange: -1, quantityBefore: 1, quantityAfter: 0, reason: 'Legacy deduction', createdById: fx.admin.userId } });
      await db.salesOrderStockFulfillment.create({ data: { salesOrderId: orderId, salesOrderItemId: itemId, productId, quantity: 1, stockMovementId: movement.id, createdById: fx.admin.userId } });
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

  it('legacy null deduction returns and reverses in unassigned stock', async () => {
    const sold = await sale(true);
    const posted = await SalesReturnRequestsService.submit(sold.orderId, fx.input(sold.itemId), fx.admin, { branchScope: scope(a) }, scope(a));
    if (posted.outcome !== 'POSTED') throw new Error('Expected posted return');
    expect((await db.product.findUniqueOrThrow({ where: { id: sold.productId } })).unassignedQuantity).toBe(1);
    await SalesReturnReversalsService.reverse(posted.salesReturn.id, { reason: 'Undo legacy return', cashRefundRecovered: true }, fx.admin, { branchScope: scope(a) }, scope(a));
    expect((await db.product.findUniqueOrThrow({ where: { id: sold.productId } })).unassignedQuantity).toBe(0);
  });

  it('receives into an unopened branch without opening it and voids from that original location', async () => {
    const productId = randomUUID();
    await db.product.create({ data: { id: productId, sku: productId, name: 'Made-up receiving product', model: 'P2A', trackStock: true, createdById: fx.admin.userId } });
    const document = await SupplierReceivingsService.create({ items: [{ productId, quantity: 4 }], receivedOn: todayInBusinessTimezone(), idempotencyKey: randomUUID() }, fx.admin, scope(a));
    expect(await balance(productId, a)).toBe(4); expect(await balance(productId, b)).toBe(0);
    expect((await db.productBranchStock.findUniqueOrThrow({ where: { productId_branchId: { productId, branchId: a } } })).openedAt).toBeNull();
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
});
