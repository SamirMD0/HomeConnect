import { assertPhase2aDatabase, retirePhase2aBranches } from '../../../test/phase2a-database';
import { Prisma, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { branchStockChecks } from '../../maintenance/invariants/branch-stock-invariants';
import { inventoryCostChecks } from '../../maintenance/invariants/inventory-cost-invariants';

const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient();
const admin = randomUUID();
const employee = randomUUID();
const accountant = randomUUID();
const a = randomUUID();
afterAll(async () => { try { await retirePhase2aBranches(db, [admin]); } finally { await db.$disconnect(); } });

const scope = { mode: 'single' as const, branchIds: [a] };
const as = (userId: string, role: string) => ({ userId, role });

database('M9 stock exceptions', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
    await db.user.createMany({ data: [
      { id: admin, username: `m9-admin-${admin}`, password: 'unused', fullName: 'M9 admin', role: 'ADMIN' },
      { id: employee, username: `m9-employee-${employee}`, password: 'unused', fullName: 'M9 employee', role: 'EMPLOYEE' },
      { id: accountant, username: `m9-accountant-${accountant}`, password: 'unused', fullName: 'M9 accountant', role: 'ACCOUNTANT' },
    ] });
    await db.branch.create({ data: { id: a, code: `M9-${a}`, name: `M9 branch ${a}`, createdById: admin } });
    await db.userBranchAccess.createMany({ data: [employee, accountant].map((userId) => ({ userId, branchId: a, grantedById: admin })) });
  }, 30_000);

  const service = async () => (await import('./stock-exceptions.service.js')).StockExceptionsService;
  /** A product with `units` in branch A at 10.00 USD each. */
  async function product(units: number) {
    const id = randomUUID();
    await db.product.create({ data: { id, sku: id, name: `M9 product ${id.slice(0, 6)}`, model: 'HRF-580NS', trackStock: true, stockQuantity: 0, createdById: admin } });
    const { BranchStockService } = await import('../branch-stock.service.js');
    await runFinancialTransaction(async (tx) => {
      await BranchStockService.open(tx, { productId: id, branchId: a, quantity: 0, userId: admin, reason: 'M9 fixture' });
      if (units) await BranchStockService.change(tx, { productId: id, branchId: a, userId: admin, quantityChange: units, movementType: 'PURCHASE_RECEIPT', valuation: { kind: 'PURCHASE', costUsd: new Prisma.Decimal(10 * units) }, reason: 'M9 fixture purchase' });
    });
    return id;
  }
  async function state(productId: string) {
    const p = await db.product.findUniqueOrThrow({ where: { id: productId }, include: { branchStock: true } });
    return { sellable: p.branchStock[0]?.quantity ?? 0, onHand: p.stockQuantity, valued: p.valuedQuantity, value: p.inventoryValueUsd.toFixed(2) };
  }
  async function healthy(productId: string) {
    const failed = [...await branchStockChecks(db, undefined, [productId]), ...await inventoryCostChecks(db, [productId])]
      .filter((check) => check.kind === 'INVARIANT' && check.status !== 'OK').map((check) => check.key);
    expect(failed).toEqual([]);
  }

  it('Missing: units leave sellable stock at once, value and books unchanged, admins notified', async () => {
    const id = await product(3);
    const entry = await (await service()).report({ productId: id, kind: 'MISSING', quantity: 1, reason: 'Shelf has 2' }, as(employee, 'EMPLOYEE'), scope);
    expect(entry).toMatchObject({ status: 'OPEN', quantity: 1, heldQuantity: 1 });
    expect('cost' in entry).toBe(false); // staff never see cost
    expect(await state(id)).toEqual({ sellable: 2, onHand: 2, valued: 3, value: '30.00' });
    const hold = await db.stockMovement.findFirstOrThrow({ where: { referenceId: entry.id, movementType: 'EXCEPTION_HOLD' } });
    expect(hold.costUsd?.toFixed(2)).toBe('0.00');
    expect(await db.userNotification.count({ where: { userId: admin, kind: 'STOCK_MISSING_REPORTED', entityId: entry.id } })).toBe(1);
    await healthy(id);
  });

  it('never goes negative, and a repeated report returns the first entry', async () => {
    const id = await product(2);
    const svc = await service();
    await expect(svc.report({ productId: id, kind: 'MISSING', quantity: 3, reason: 'too many' }, as(employee, 'EMPLOYEE'), scope)).rejects.toMatchObject({ code: 'INSUFFICIENT_BRANCH_STOCK' });
    const key = `phone-${randomUUID()}`;
    const first = await svc.report({ productId: id, kind: 'MISSING', quantity: 1, reason: 'twice', idempotencyKey: key }, as(employee, 'EMPLOYEE'), scope);
    const again = await svc.report({ productId: id, kind: 'MISSING', quantity: 1, reason: 'twice', idempotencyKey: key }, as(employee, 'EMPLOYEE'), scope);
    expect(again.id).toBe(first.id);
    expect((await state(id)).sellable).toBe(1);
  });

  it('only an admin closes Missing; found puts the units back', async () => {
    const id = await product(3);
    const svc = await service();
    const entry = await svc.report({ productId: id, kind: 'MISSING', quantity: 2, reason: 'not on shelf' }, as(employee, 'EMPLOYEE'), scope);
    for (const [user, role] of [[employee, 'EMPLOYEE'], [accountant, 'ACCOUNTANT']] as const) {
      await expect(svc.closeMissing(entry.id, { reason: 'FOUND' }, as(user, role), scope)).rejects.toMatchObject({ statusCode: 403 });
    }
    const closed = await svc.closeMissing(entry.id, { reason: 'FOUND', note: 'in the back room' }, as(admin, 'ADMIN'), scope);
    expect(closed).toMatchObject({ status: 'CLOSED', closeReason: 'FOUND', heldQuantity: 0 });
    expect(await state(id)).toEqual({ sellable: 3, onHand: 3, valued: 3, value: '30.00' });
    expect(await db.userNotification.count({ where: { userId: employee, kind: 'STOCK_EXCEPTION_UPDATED', entityId: entry.id } })).toBe(1);
    // A resend of the same close is answered without a second movement.
    await svc.closeMissing(entry.id, { reason: 'FOUND' }, as(admin, 'ADMIN'), scope);
    expect(await db.stockMovement.count({ where: { referenceId: entry.id } })).toBe(2);
    await expect(svc.closeMissing(entry.id, { reason: 'LOST' }, as(admin, 'ADMIN'), scope)).rejects.toMatchObject({ code: 'STOCK_EXCEPTION_CLOSED' });
    await healthy(id);
  });

  it('lost writes the units off through DAMAGE_LOSS at average cost', async () => {
    const id = await product(3);
    const svc = await service();
    const entry = await svc.report({ productId: id, kind: 'MISSING', quantity: 1, reason: 'gone' }, as(employee, 'EMPLOYEE'), scope);
    const closed = await svc.closeMissing(entry.id, { reason: 'LOST' }, as(admin, 'ADMIN'), scope);
    expect(closed.cost?.lossUsd).toBe('10.00');
    expect(await state(id)).toEqual({ sellable: 2, onHand: 2, valued: 2, value: '20.00' });
    const loss = await db.stockMovement.findFirstOrThrow({ where: { referenceId: entry.id, movementType: 'DAMAGE_LOSS' } });
    expect(loss.costUsd?.toFixed(2)).toBe('-10.00');
    await healthy(id);
  });

  it('it was a sale: the late sale consumes the held units in one transaction', async () => {
    const id = await product(3);
    const svc = await service();
    const entry = await svc.report({ productId: id, kind: 'MISSING', quantity: 1, reason: 'sold, not entered' }, as(employee, 'EMPLOYEE'), scope);
    const orderId = randomUUID(), itemId = randomUUID();
    await db.salesOrder.create({ data: { id: orderId, branchId: a, orderNumber: `SO-M9-${orderId}`, salesChannel: 'SHOP_DIRECT', orderDate: new Date(),
      fulfillmentStatus: 'CONFIRMED', itemsSubtotal: '15.00', totalAmount: '15.00', remainingAmount: '15.00', baseSubtotal: '15.00', baseTotalAmount: '15.00',
      basePaidAmount: '0.00', baseRemainingAmount: '15.00', createdById: admin } });
    await db.salesOrderItem.create({ data: { id: itemId, salesOrderId: orderId, productId: id, productNameSnapshot: 'M9', productModelSnapshot: 'HRF-580NS', skuSnapshot: 'M9',
      quantity: 1, unitPrice: '15.00', lineTotal: '15.00', baseUnitPrice: '15.00', baseLineTotal: '15.00', taxRateSnapshot: '0.000', taxCodeSnapshot: null,
      unitPriceExVat: '15.00', vatAmount: '0.00', lineTotalIncVat: '15.00' } });
    await expect(svc.closeMissing(entry.id, { reason: 'SALE' }, as(admin, 'ADMIN'), scope)).rejects.toThrow(/late sale/);
    const closed = await svc.closeMissing(entry.id, { reason: 'SALE', salesOrderId: orderId }, as(admin, 'ADMIN'), scope);
    expect(closed).toMatchObject({ status: 'CLOSED', closeReason: 'SALE', salesOrderId: orderId });
    // Sellable stock is what it was after the report: the sale used the held unit, not a shelf unit.
    expect(await state(id)).toEqual({ sellable: 2, onHand: 2, valued: 2, value: '20.00' });
    const fulfillment = await db.salesOrderStockFulfillment.findFirstOrThrow({ where: { salesOrderItemId: itemId } });
    expect(fulfillment.costUsd?.toFixed(2)).toBe('10.00');
    await healthy(id);
  });

  it('Not sellable: accountant moves it, back to stock returns units, only admin writes off', async () => {
    const id = await product(4);
    const svc = await service();
    const broken = await svc.report({ productId: id, kind: 'NOT_SELLABLE', quantity: 2, reason: 'cracked screen' }, as(employee, 'EMPLOYEE'), scope);
    expect(await state(id)).toEqual({ sellable: 2, onHand: 2, valued: 4, value: '40.00' });
    await expect(svc.changeStatus(broken.id, { status: 'SENT_TO_SUPPLIER' }, as(employee, 'EMPLOYEE'), scope)).rejects.toMatchObject({ statusCode: 403 });
    await svc.changeStatus(broken.id, { status: 'SENT_TO_SUPPLIER', note: 'to the agent' }, as(accountant, 'ACCOUNTANT'), scope);
    await expect(svc.changeStatus(broken.id, { status: 'WRITTEN_OFF' }, as(accountant, 'ACCOUNTANT'), scope)).rejects.toMatchObject({ statusCode: 403 });
    const back = await svc.changeStatus(broken.id, { status: 'BACK_TO_STOCK' }, as(accountant, 'ACCOUNTANT'), scope);
    expect(back).toMatchObject({ status: 'BACK_TO_STOCK', heldQuantity: 0, open: false });
    expect(await state(id)).toEqual({ sellable: 4, onHand: 4, valued: 4, value: '40.00' });
    expect(await db.userNotification.count({ where: { userId: employee, kind: 'STOCK_EXCEPTION_UPDATED', entityId: broken.id } })).toBe(2);

    const scrap = await svc.report({ productId: id, kind: 'NOT_SELLABLE', quantity: 1, reason: 'water damage' }, as(employee, 'EMPLOYEE'), scope);
    await svc.changeStatus(scrap.id, { status: 'WRITTEN_OFF' }, as(admin, 'ADMIN'), scope);
    expect(await state(id)).toEqual({ sellable: 3, onHand: 3, valued: 3, value: '30.00' });
    const events = await db.stockExceptionEvent.findMany({ where: { exceptionId: broken.id }, orderBy: { at: 'asc' } });
    expect(events.map((event) => event.toStatus)).toEqual(['WAITING_REPAIR', 'SENT_TO_SUPPLIER', 'BACK_TO_STOCK']);
    await healthy(id);
  });

  it('an import shortage holds no units and closes without moving stock', async () => {
    const id = await product(0);
    const svc = await service();
    const created = await runFinancialTransaction((tx) => svc.createFromImport(tx, { productId: id, branchId: a, quantity: 1, userId: admin, importId: randomUUID(), fileName: 'stock.csv', rowNumber: 7, externalCode: 'HRF-580NS' }));
    expect(created).toMatchObject({ kind: 'MISSING', status: 'OPEN', quantity: 1, heldQuantity: 0, source: 'IMPORT' });
    await svc.closeMissing(created.id, { reason: 'LOST' }, as(admin, 'ADMIN'), scope);
    expect(await db.stockMovement.count({ where: { referenceId: created.id } })).toBe(0);
    await healthy(id);
  });

  it('is never deleted and its history is append-only', async () => {
    const id = await product(1);
    const entry = await (await service()).report({ productId: id, kind: 'MISSING', quantity: 1, reason: 'keep me' }, as(employee, 'EMPLOYEE'), scope);
    await expect(db.stockException.delete({ where: { id: entry.id } })).rejects.toThrow();
    await expect(db.stockExceptionEvent.deleteMany({ where: { exceptionId: entry.id } })).rejects.toThrow();
    await expect(db.stockExceptionEvent.updateMany({ where: { exceptionId: entry.id }, data: { note: 'edited' } })).rejects.toThrow();
    expect(await db.syncChange.count({ where: { entity: 'stock_exception', entityId: entry.id } })).toBeGreaterThan(0);
  });

  it('lists by branch scope with cost for admins only and counts overdue Missing', async () => {
    const id = await product(2);
    const svc = await service();
    const entry = await svc.report({ productId: id, kind: 'MISSING', quantity: 1, reason: 'old one' }, as(employee, 'EMPLOYEE'), scope);
    await db.stockException.update({ where: { id: entry.id }, data: { reportedAt: new Date(Date.now() - 8 * 86_400_000) } });
    const staff = await svc.list({ kind: 'MISSING', productId: id }, as(employee, 'EMPLOYEE'), scope);
    expect(staff.items[0]).toMatchObject({ id: entry.id, overdue: true });
    expect('cost' in staff.items[0]!).toBe(false);
    const owner = await svc.list({ kind: 'MISSING', productId: id }, as(admin, 'ADMIN'), scope);
    expect(owner.items[0]?.cost?.heldValueUsd).toBe('10.00');
    const summary = await svc.summary(as(admin, 'ADMIN'), scope);
    expect(summary.overdueMissing).toBeGreaterThanOrEqual(1);
  });
});
