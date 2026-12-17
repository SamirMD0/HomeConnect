import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { accountingDbEnabled, withAccountingFixture } from '../../test/accounting-fixture';
import { recordExpense } from '../treasury/expenses';
import { SalesOrdersRepository } from '../sales/sales-orders/sales-orders.repository';
import { recordPayments } from '../sales/new-sale/new-sale.service';
import { newSaleSchema } from '../sales/new-sale/new-sale.validator';
import { captureAccountingTransaction } from './capture-transaction';
import { openingPreview, postOpening } from './opening.service';
import { reconciliation } from './reports.service';

type F = { actorId: string; branchId: string; cashUsdId: string; cashLbpId: string };
type Tx = Prisma.TransactionClient;

// Books start in 2032 so the shared test database's leftovers sit inside the opening.
async function openBooks(tx: Tx, f: F) {
  await tx.accountingSettings.update({ where: { id: 1 }, data: { captureLiveAt: new Date('2031-12-20T08:00:00Z'), homeBranchId: f.branchId, startDate: new Date('2032-01-01T00:00:00Z') } });
  await tx.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '89500', effectiveFrom: new Date('2031-12-01T00:00:00Z'), createdById: f.actorId } });
  const capital = await tx.expenseCategory.create({ data: { nameEn: 'Capital', nameAr: 'رأس المال', kind: 'CAPITAL_IN' } });
  await recordExpense(tx, { branchId: f.branchId, userId: f.actorId, boxId: f.cashUsdId, categoryId: capital.id, businessDate: '2031-12-25', amount: '500', currency: 'USD', note: 'Capital / رأس المال', requestId: randomUUID() });
  await captureAccountingTransaction(tx);
  const preview = await openingPreview(tx, '2032-01-01');
  expect(preview.blockers).toEqual([]);
  await postOpening(tx, { userId: f.actorId, startDate: '2032-01-01', hash: preview.hash });
}

/** A delivered USD sale of $100 as the New sale engine leaves it, with its remainder as a linked debt. */
async function usdSale(tx: Tx, f: F, customerId: string, paid: string) {
  const remaining = new Prisma.Decimal(100).minus(paid).toFixed(2);
  const sale = await tx.salesOrder.create({ data: { branchId: f.branchId, customerId, orderNumber: randomUUID(), salesChannel: 'SHOP_DIRECT', orderDate: new Date('2032-01-10'),
    fulfillmentStatus: 'DELIVERED', currency: 'USD', exchangeRate: '1', itemsSubtotal: '100', totalAmount: '100', paidAmount: paid, remainingAmount: remaining,
    baseSubtotal: '100', baseTotalAmount: '100', basePaidAmount: paid, baseRemainingAmount: remaining, createdById: f.actorId } });
  if (Number(remaining) > 0) await tx.debt.create({ data: { branchId: f.branchId, customerId, sourceSalesOrderId: sale.id, description: 'New sale remainder',
    originalAmount: remaining, baseOriginalAmount: remaining, recognitionDate: new Date('2032-01-10'), dueDate: new Date('2032-03-01'), createdById: f.actorId } });
  await captureAccountingTransaction(tx);
  return (await SalesOrdersRepository.findById(sale.id, tx))!;
}

function customerRows(rec: Awaited<ReturnType<typeof reconciliation>>, customerId: string) {
  return rec.sections.CUSTOMER.filter((row) => row.label.customerId === customerId).map((row) => [row.label.code, row.label.currency, row.operational, row.ledger, row.difference]);
}

describe.runIf(accountingDbEnabled)('M10 New sale: a split payment in the other currency settles the sale in its own currency', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2032-01-10T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    ['a quick sale paid $50 and the rest in LBP', '100.00', [['USD', '50.00'], ['LBP', '4475000']]],
    ['a partly paid invoice ($20 and $20 in LBP)', '40.00', [['USD', '20.00'], ['LBP', '1790000']]],
  ] as const)('keeps 411111 and 419101 reconciled for %s', async (_name, paid, splits) => {
    await withAccountingFixture(async (tx, f) => {
      await openBooks(tx, f);
      const customer = await tx.customer.create({ data: { branchId: f.branchId, name: 'Split customer', phone: randomUUID(), createdBy: f.actorId } });
      const order = await usdSale(tx, f, customer.id, paid);
      const input = newSaleSchema.parse({ idempotencyKey: `split-${randomUUID()}`, mode: paid === '100.00' ? 'QUICK' : 'INVOICE', customerId: customer.id, orderDate: '2032-01-10',
        items: [{ manualProductName: 'Made-up fridge', quantity: 1, unitPrice: '100.00' }],
        payments: splits.map(([currency, amount]) => ({ method: 'CASH', currency, amount, boxId: currency === 'USD' ? f.cashUsdId : f.cashLbpId })) });
      await recordPayments(tx, order, input, { userId: f.actorId, role: 'ADMIN' }, 'fingerprint', '89500');
      await captureAccountingTransaction(tx);

      const lbp = await tx.payment.findFirstOrThrow({ where: { salesOrderId: order.id, currency: 'LBP' } });
      expect([lbp.exchangeRate.toFixed(0), lbp.baseAmount.toFixed(2), (lbp.sourceSnapshot as { saleAmount: string }).saleAmount]).toEqual(['89500', splits[1][1] === '4475000' ? '50.00' : '20.00', splits[1][1] === '4475000' ? '50.00' : '20.00']);
      const rec = await reconciliation(tx);
      const rows = customerRows(rec, customer.id);
      // Nothing in LBP: the customer owes only the USD remainder of a USD sale.
      expect(rows.filter((row) => row[1] === 'LBP' && row[3] !== '0' && row[3] !== '0.00')).toEqual([]);
      expect(rows.filter((row) => row[4] !== '0.00' && row[4] !== '0')).toEqual([]);
      expect(rec.zero).toBe(true);
    });
  });
});
