import { assertPhase2aDatabase, retirePhase2aBranches } from '../../../test/phase2a-database';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BranchStockService } from '../../inventory/branch-stock.service';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { businessDateToPrisma, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { newSaleSchema } from './new-sale.validator';
import { NewSaleService } from './new-sale.service';
import { buildSyncRecord } from '../../sync/sync-feed.service';

/**
 * M10 New sale against a real database: split payments land in the right boxes,
 * the box rules hold for staff, and each stock source moves stock as promised.
 */
const database = process.env.RUN_BRANCH_STOCK_DB_TESTS === '1' ? describe : describe.skip;
const db = new PrismaClient();
const today = todayInBusinessTimezone();
const admin = { userId: randomUUID(), role: 'ADMIN' };
const staff = { userId: randomUUID(), role: 'EMPLOYEE' };
const accountant = { userId: randomUUID(), role: 'ACCOUNTANT' };
const a = randomUUID(), b = randomUUID();
const scope = (id: string) => ({ mode: 'single' as const, branchIds: [id] });
const boxes = { branchUsd: randomUUID(), branchLbp: randomUUID(), unkeptUsd: randomUUID(), bankUsd: randomUUID(), bankUsd2: randomUUID() };
let customerId: string;

afterAll(async () => { try {
  // Only one default may exist: leaving ours breaks suites that run later.
  await db.taxProfile.updateMany({ where: { code: `M10_ZERO_${a.slice(0, 8)}` }, data: { isDefault: false } });
  await retirePhase2aBranches(db, [admin.userId]); } finally { await db.$disconnect(); } });

async function product(stock: Record<string, number>) {
  const id = randomUUID();
  await db.product.create({ data: { id, sku: id, name: 'Made-up New sale fridge', model: 'M10', trackStock: true, costPrice: '5.00', createdById: admin.userId } });
  for (const [branchId, quantity] of Object.entries(stock)) {
    await runFinancialTransaction((tx) => BranchStockService.open(tx, { productId: id, branchId, quantity, userId: admin.userId, reason: 'M10 opening' }));
  }
  return id;
}
const quantity = async (productId: string, branchId: string) => (await db.productBranchStock.findUnique({ where: { productId_branchId: { productId, branchId } } }))?.quantity ?? 0;
const balance = async (id: string) => (await db.cashBox.findUniqueOrThrow({ where: { id } })).balance.toFixed(2);
const custody = (userId: string, currency: 'USD' | 'LBP') => db.cashBox.findUnique({ where: { ownerUserId_branchId_currency: { ownerUserId: userId, branchId: a, currency } } });
const sale = (overrides: Record<string, unknown>) => newSaleSchema.parse({ idempotencyKey: `m10-${randomUUID()}`, mode: 'QUICK', orderDate: today, ...overrides });

database('M10 New sale: payments, cash boxes and stock', () => {
  beforeAll(async () => {
    assertPhase2aDatabase();
    await db.user.createMany({ data: [admin, staff, accountant].map((user) => ({ id: user.userId, username: user.userId, password: 'unused', fullName: `M10 ${user.role}`, role: user.role as 'ADMIN' })) });
    await db.branch.createMany({ data: [a, b].map((id, index) => ({ id, code: id, name: `M10 ${index ? 'Warehouse' : 'Shop'} ${id.slice(0, 6)}`, createdById: admin.userId })) });
    await db.userBranchAccess.createMany({ data: [staff, accountant].map((user) => ({ userId: user.userId, branchId: a, grantedById: admin.userId })) });
    // Selling straight from the warehouse moves its stock, so it needs access there too.
    await db.userBranchAccess.create({ data: { userId: accountant.userId, branchId: b, grantedById: admin.userId } });
    const box = (id: string, name: string, kind: 'BRANCH_CASH' | 'BANK', currency: 'USD' | 'LBP') => ({ id, branchId: a, name, kind, currency, openedAt: new Date(), openedById: admin.userId });
    await db.cashBox.createMany({ data: [
      box(boxes.branchUsd, 'M10 shop cash USD', 'BRANCH_CASH', 'USD'), box(boxes.branchLbp, 'M10 shop cash LBP', 'BRANCH_CASH', 'LBP'),
      box(boxes.unkeptUsd, 'M10 safe USD', 'BRANCH_CASH', 'USD'), box(boxes.bankUsd, 'M10 bank', 'BANK', 'USD'), box(boxes.bankUsd2, 'M10 bank 2', 'BANK', 'USD'),
    ] });
    await db.cashBoxKeeper.createMany({ data: [boxes.branchUsd, boxes.branchLbp].map((boxId) => ({ boxId, userId: staff.userId, grantedById: admin.userId })) });
    if (!await db.exchangeRate.findFirst({ where: { fromCurrency: 'USD', toCurrency: 'LBP', effectiveFrom: { lte: businessDateToPrisma(today) } } })) {
      await db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '89500', effectiveFrom: new Date('2020-01-01T00:00:00Z'), createdById: admin.userId } });
    }
    if (!await db.taxProfile.findFirst({ where: { isDefault: true, isActive: true } })) {
      // The shop is not VAT-registered: its default is a zero rate (Settings -> Sales tax -> LB_ZERO).
      const rate = await db.taxRate.create({ data: { code: `M10_ZERO_${a.slice(0, 8)}`, name: 'M10 zero', nameAr: 'صفر', ratePercent: '0.000', effectiveFrom: new Date('2020-01-01'), createdById: admin.userId } });
      await db.taxProfile.create({ data: { code: `M10_ZERO_${a.slice(0, 8)}`, name: 'M10 zero', nameAr: 'صفر', taxRateId: rate.id, isDefault: true } });
    }
    customerId = randomUUID();
    await db.customer.create({ data: { id: customerId, branchId: a, name: 'M10 customer', phone: `m10-${customerId.slice(0, 8)}`, createdBy: admin.userId } });
  }, 60_000);

  it('offers staff their own custody first and only the branch cash boxes they keep', async () => {
    const usd = await NewSaleService.boxes(staff.userId, scope(a), 'USD', 'CASH');
    expect(usd[0]).toMatchObject({ kind: 'CUSTODY', isDefault: true });
    expect(usd.map((option) => option.id)).toContain(boxes.branchUsd);
    expect(usd.map((option) => option.id)).not.toContain(boxes.unkeptUsd);
    expect((await NewSaleService.boxes(admin.userId, scope(a), 'USD', 'CASH')).map((option) => option.id)).toContain(boxes.unkeptUsd);
    expect(await NewSaleService.boxes(staff.userId, scope(a), 'USD', 'CARD')).toHaveLength(1);
    expect((await NewSaleService.boxes(admin.userId, scope(a), 'USD', 'CARD')).map((option) => option.id).sort()).toEqual([boxes.bankUsd, boxes.bankUsd2].sort());
    await expect(NewSaleService.boxes(staff.userId, scope(a), 'LBP', 'CARD')).rejects.toThrow(/No active LBP bank box/);
  });

  it('splits a staff walk-in quick sale over USD custody and an LBP branch box, and deducts here', async () => {
    const productId = await product({ [a]: 3 });
    const order = await NewSaleService.checkout(sale({
      items: [{ productId, quantity: 1, unitPrice: '100.00' }],
      payments: [
        { method: 'CASH', currency: 'USD', amount: '60.00' },
        { method: 'CASH', currency: 'LBP', amount: '3580000', boxId: boxes.branchLbp },
      ],
    }), staff, {}, scope(a));
    expect(order).toMatchObject({ customerId: null, fulfillmentStatus: 'DELIVERED', paymentStatus: 'PAID' });
    expect(Number(order.remainingAmount)).toBe(0);
    const payments = await db.payment.findMany({ where: { salesOrderId: order.id }, orderBy: { idempotencyKey: 'asc' } });
    expect(payments.map((payment) => [payment.currency, payment.totalAmount.toFixed(2), payment.baseAmount.toFixed(2)]))
      .toEqual([['USD', '60.00', '60.00'], ['LBP', '3580000.00', '40.00']]);
    expect(await balance((await custody(staff.userId, 'USD'))!.id)).toBe('60.00');
    expect(await balance(boxes.branchLbp)).toBe('3580000.00');
    expect(await quantity(productId, a)).toBe(2);
    expect((await db.salesOrderItem.findFirstOrThrow({ where: { salesOrderId: order.id } })).stockSource).toBe('HERE');
    expect(await db.salesOrderStockFulfillment.count({ where: { salesOrderId: order.id, status: 'ACTIVE' } })).toBe(1);
  });

  it('sells below the minimum or at its own rate only when the admin says so, reason or not', async () => {
    const productId = await product({ [a]: 5 });
    await db.product.update({ where: { id: productId }, data: { costPrice: '90.00', price: '200.00' } });
    const cheap = (extra: Record<string, unknown>) => NewSaleService.checkout(sale({
      items: [{ productId, quantity: 1, unitPrice: '50.00' }], payments: [{ method: 'CASH', currency: 'USD', amount: '50.00', boxId: boxes.branchUsd }], ...extra,
    }), admin, {}, scope(a));
    await expect(cheap({})).rejects.toMatchObject({ statusCode: 400 });
    await expect(cheap({ confirmBelowMinimumPrice: false, overrideReason: 'A note, not a yes' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(cheap({ confirmBelowMinimumPrice: true })).resolves.toMatchObject({ paymentStatus: 'PAID' });
    await expect(cheap({ overrideReason: 'Old screen reason' })).resolves.toMatchObject({ paymentStatus: 'PAID' });
    // A rate of its own is a separate yes; only a sale in pounds can have one.
    const inPounds = await product({ [a]: 1 });
    await db.product.update({ where: { id: inPounds }, data: { priceCurrency: 'LBP', costPrice: null } });
    const ownRate = (extra: Record<string, unknown>) => cheap({ currency: 'LBP', exchangeRate: '89000', items: [{ productId: inPounds, quantity: 1, unitPrice: '30000000' }],
      payments: [{ method: 'CASH', currency: 'LBP', amount: '30000000', boxId: boxes.branchLbp }], ...extra });
    await expect(ownRate({})).rejects.toMatchObject({ statusCode: 400 });
    await expect(ownRate({ confirmCustomRate: false, overrideReason: 'A note, not a yes' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(ownRate({ confirmCustomRate: true })).resolves.toMatchObject({ paymentStatus: 'PAID' });
    expect(await quantity(productId, a)).toBe(3);
  });

  it('refuses a box staff do not keep, and leaves nothing behind', async () => {
    const productId = await product({ [a]: 2 });
    const input = sale({ items: [{ productId, quantity: 1, unitPrice: '10.00' }], payments: [{ method: 'CASH', currency: 'USD', amount: '10.00', boxId: boxes.unkeptUsd }] });
    await expect(NewSaleService.checkout(input, staff, {}, scope(a))).rejects.toThrow(/branch cash box you keep/);
    expect(await db.salesOrder.count({ where: { idempotencyKey: input.idempotencyKey } })).toBe(0);
    expect(await quantity(productId, a)).toBe(2);
    expect(await balance(boxes.unkeptUsd)).toBe('0.00');
  });

  it('takes the phone\'s bank-default id as the PC\'s default bank box, and refuses staff another bank', async () => {
    const productId = await product({ [a]: 2 });
    const banks = async () => Object.fromEntries((await db.cashBox.findMany({ where: { id: { in: [boxes.bankUsd, boxes.bankUsd2] } } })).map((box) => [box.id, Number(box.balance)]));
    const before = await banks();
    const order = await NewSaleService.checkout(sale({ items: [{ productId, quantity: 1, unitPrice: '10.00' }], payments: [{ method: 'CARD', currency: 'USD', amount: '10.00', boxId: `bank-default:${a}:USD` }] }), staff, {}, scope(a));
    expect(order.paymentStatus).toBe('PAID');
    const after = await banks();
    const moved = Object.keys(after).filter((id) => after[id] !== before[id]);
    expect(moved).toHaveLength(1);
    expect(after[moved[0]!]! - before[moved[0]!]!).toBe(10);
    const other = Object.keys(after).find((id) => id !== moved[0])!;
    await expect(NewSaleService.checkout(sale({ items: [{ productId, quantity: 1, unitPrice: '10.00' }], payments: [{ method: 'CARD', currency: 'USD', amount: '10.00', boxId: other }] }), staff, {}, scope(a)))
      .rejects.toThrow(/Only an admin may choose another bank box/);
  });

  it('keeps staff to quick sales paid in full', async () => {
    const productId = await product({ [a]: 2 });
    await expect(NewSaleService.checkout(sale({ mode: 'INVOICE', customerId, items: [{ productId, quantity: 1, unitPrice: '10.00' }] }), staff, {}, scope(a)))
      .rejects.toThrow(/Staff make quick sales/);
    await expect(NewSaleService.checkout(sale({ customerId, items: [{ productId, quantity: 1, unitPrice: '10.00' }], payments: [{ method: 'CASH', currency: 'USD', amount: '4.00' }] }), staff, {}, scope(a)))
      .rejects.toThrow(/paid in full/);
    expect(await quantity(productId, a)).toBe(2);
  });

  it('lets an accountant invoice a partly paid sale by card, with each stock source', async () => {
    const fromWarehouse = await product({ [a]: 0, [b]: 4 });
    const requested = await product({ [a]: 0, [b]: 2 });
    const waiting = await product({ [a]: 0 });
    const input = sale({
      mode: 'INVOICE', customerId, debtDueDate: today,
      items: [
        { productId: fromWarehouse, quantity: 1, unitPrice: '100.00', stockSource: 'FROM_BRANCH', stockBranchId: b },
        { productId: requested, quantity: 2, unitPrice: '50.00', stockSource: 'TRANSFER', stockBranchId: b },
        { productId: waiting, quantity: 1, unitPrice: '50.00', stockSource: 'WAITING' },
      ],
      payments: [{ method: 'CARD', currency: 'USD', amount: '75.00' }],
    });
    const order = await NewSaleService.checkout(input, accountant, {}, scope(a));
    expect(order).toMatchObject({ fulfillmentStatus: 'CONFIRMED', paymentStatus: 'PARTIALLY_PAID' });
    expect(order.remainingAmount).toBe('175.00');
    expect(order.debtId).toBeTruthy();
    const bank = (await db.payment.findFirstOrThrow({ where: { salesOrderId: order.id } })).id;
    const voucher = await db.treasuryVoucher.findFirstOrThrow({ where: { sourceId: bank, type: 'RECEIPT' }, include: { toBox: true } });
    expect(voucher.toBox).toMatchObject({ kind: 'BANK', branchId: a });
    expect(voucher.amount.toFixed(2)).toBe('75.00');
    // Sold from the warehouse: moved here and deducted in one step.
    expect(await quantity(fromWarehouse, b)).toBe(3);
    expect(await quantity(fromWarehouse, a)).toBe(0);
    const lines = await db.salesOrderItem.findMany({ where: { salesOrderId: order.id }, include: { stockTransfer: true, stockFulfillments: true } });
    const line = (productId: string) => lines.find((item) => item.productId === productId)!;
    expect(line(fromWarehouse)).toMatchObject({ stockSource: 'FROM_BRANCH', stockSourceBranchId: b });
    expect(line(fromWarehouse).stockTransfer?.status).toBe('RECEIVED');
    expect(line(fromWarehouse).stockFulfillments).toHaveLength(1);
    // Transfer first: a draft request, nothing deducted yet.
    expect(line(requested).stockTransfer).toMatchObject({ status: 'DRAFT', fromBranchId: b, toBranchId: a });
    expect(line(requested).stockFulfillments).toHaveLength(0);
    expect(await quantity(requested, b)).toBe(2);
    // Waiting for stock: no stock moves, sellable never negative.
    expect(line(waiting)).toMatchObject({ stockSource: 'WAITING', stockTransferId: null });
    expect(await quantity(waiting, a)).toBe(0);
    expect((await (await import('../../maintenance/invariants/branch-stock-invariants.js')).branchStockChecks(db, undefined, [fromWarehouse, requested, waiting])).every((check) => check.count === 0)).toBe(true);
    // The same request again is the same sale: no second payment or transfer.
    const replay = await NewSaleService.checkout(input, accountant, {}, scope(a));
    expect(replay.id).toBe(order.id);
    expect(await db.payment.count({ where: { salesOrderId: order.id } })).toBe(1);
    expect(await db.stockTransfer.count({ where: { idempotencyKey: { startsWith: `sale:${input.idempotencyKey}` } } })).toBe(2);
  });

  it('refuses to sell more than another branch holds', async () => {
    const productId = await product({ [a]: 0, [b]: 1 });
    await expect(NewSaleService.checkout(sale({ items: [{ productId, quantity: 2, unitPrice: '10.00', stockSource: 'FROM_BRANCH', stockBranchId: b }],
      payments: [{ method: 'CASH', currency: 'USD', amount: '20.00' }] }), admin, {}, scope(a))).rejects.toThrow(/Only 1 in/);
    expect(await quantity(productId, b)).toBe(1);
  });

  it('puts a cheque in the cheque wallet', async () => {
    const productId = await product({ [a]: 1 });
    const order = await NewSaleService.checkout(sale({ mode: 'INVOICE', customerId, items: [{ productId, quantity: 1, unitPrice: '30.00' }],
      payments: [{ method: 'CHECK', currency: 'USD', amount: '30.00', cheque: { number: `M10-${randomUUID().slice(0, 6)}`, bankName: 'Made-up bank', partyName: 'M10 customer', issueDate: today, dueDate: today } }] }), accountant, {}, scope(a));
    const payment = await db.payment.findFirstOrThrow({ where: { salesOrderId: order.id } });
    const cheque = await db.cheque.findUniqueOrThrow({ where: { paymentId: payment.id }, include: { walletBox: true } });
    expect(cheque).toMatchObject({ status: 'ON_HAND', direction: 'IN' });
    expect(cheque.walletBox?.kind).toBe('CHEQUE_WALLET');
  });

  it('honours the rate a queued phone sale used when the rate changed before delivery, and refuses one never in force', async () => {
    // A made-up past day with its own rates: 88000 at the start, 90000 from midday.
    const day = `2021-0${1 + Math.floor(Math.random() * 9)}-1${Math.floor(Math.random() * 9)}`;
    const made = await Promise.all([['88000', `${day}T00:00:00Z`], ['90000', `${day}T12:00:00Z`]].map(([rate, at]) =>
      db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate, effectiveFrom: new Date(at), createdById: admin.userId } })));
    try {
      const split = (paymentRate: string | undefined, lbp: string) => sale({ orderDate: day, items: [{ manualProductName: 'Made-up kettle', quantity: 1, unitPrice: '40.00' }], ...(paymentRate ? { paymentRate } : {}),
        payments: [{ method: 'CASH', currency: 'USD', amount: '20.00' }, { method: 'CASH', currency: 'LBP', amount: lbp }] });
      // Queued at 88000; the PC now converts that day at 90000, but the phone's rate was in force that day.
      const queued = await NewSaleService.checkout(split('88000', '1760000'), admin, {}, scope(a));
      expect(queued.paymentStatus).toBe('PAID');
      const lbp = await db.payment.findFirstOrThrow({ where: { salesOrderId: queued.id, currency: 'LBP' } });
      expect([lbp.exchangeRate.toFixed(0), lbp.baseAmount.toFixed(2)]).toEqual(['88000', '20.00']);
      // Without a screen rate, a past day converts at the rate in force by its end.
      expect((await NewSaleService.checkout(split(undefined, '1800000'), admin, {}, scope(a))).paymentStatus).toBe('PAID');
      expect(await NewSaleService.rate(day)).toMatchObject({ rate: '90000.000000' });
      // A rate that was never in force that day is refused, and nothing is left behind.
      const wrong = split('91000', '1820000');
      await expect(NewSaleService.checkout(wrong, admin, {}, scope(a))).rejects.toThrow(/was not in force/);
      expect(await db.salesOrder.count({ where: { idempotencyKey: wrong.idempotencyKey } })).toBe(0);
    } finally {
      await db.exchangeRate.deleteMany({ where: { id: { in: made.map((row) => row.id) } } }).catch(() => undefined);
    }
  });

  it('sends a new USD to LBP rate to every phone', async () => {
    const effectiveFrom = new Date('2019-01-0' + (1 + Math.floor(Math.random() * 8)) + 'T00:00:00Z');
    const rate = await db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '89000', effectiveFrom: new Date(effectiveFrom.getTime() + Math.floor(Math.random() * 3600) * 1000), createdById: admin.userId } });
    try {
      expect(await db.syncChange.count({ where: { entity: 'exchange_rate', entityId: rate.id } })).toBe(1);
      const record = await buildSyncRecord({ entity: 'exchange_rate', entityId: rate.id, branchId: null }, scope(a));
      expect(record).toMatchObject({ entity: 'exchange_rate', branchId: null, minRole: null, op: 'upsert',
        data: { id: rate.id, fromCurrency: 'USD', toCurrency: 'LBP', rate: '89000.000000' } });
    } finally {
      await db.exchangeRate.delete({ where: { id: rate.id } });
    }
  });

  it('gives every seller today\'s rate, the one the PC converts with', async () => {
    const today = await db.exchangeRate.findFirstOrThrow({ where: { fromCurrency: 'USD', toCurrency: 'LBP', effectiveFrom: { lte: new Date() } }, orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }] });
    expect(await NewSaleService.rate()).toEqual({ fromCurrency: 'USD', toCurrency: 'LBP', rate: today.rate.toFixed(6), effectiveFrom: today.effectiveFrom.toISOString() });
  });
});
