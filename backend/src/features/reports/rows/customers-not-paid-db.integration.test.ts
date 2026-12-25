import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, describe } from 'vitest';
import { treasuryDbEnabled, treasuryFixture, type TreasuryFixture } from '../../../test/treasury-fixture';
import { todayInBusinessTimezone } from '../../financial/domain/business-date';
import { DebtsService } from '../../financial/debts/debts.service';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { recordCustomerAdvance, refundCustomerAdvance } from '../../treasury/customer-advances';
import { TreasuryService } from '../../treasury/treasury.service';
import { MonthlyReviewService } from '../monthly-review/monthly-review.service';
import { ReportRowsService } from './report-rows.service';

describe.runIf(treasuryDbEnabled)('customers who did not pay, month by month', () => {
  let f: TreasuryFixture;
  const today = () => todayInBusinessTimezone();
  const day = (monthsAgo: number, date = 15) => {
    const [year, month] = today().split('-').map(Number);
    return new Date(Date.UTC(year, month - 1 - monthsAgo, date, 10));
  };
  const month = (monthsAgo: number) => {
    const start = day(monthsAgo, 1);
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
    return { period: 'custom' as const, from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
  };
  const user = () => ({ userId: f.admin.id, role: 'ADMIN' });
  const owes = async (name: string, monthsAgo: number) => {
    const customer = await f.db.customer.create({ data: { branchId: f.branch.id, name, phone: randomUUID(), createdBy: f.admin.id, createdAt: day(monthsAgo) } });
    const debt = await DebtsService.createDebt(customer.id, { amount: '100', description: 'Synthetic debt', dueDate: today() }, user());
    await f.db.debt.update({ where: { id: debt.id }, data: { createdAt: day(monthsAgo) } });
    return { customerId: customer.id, debtId: debt.id };
  };
  const pays = (debtId: string, amount: string) => DebtsService.recordDebtPayment(debtId,
    { amount, currency: 'USD', paymentDate: today(), paymentMethod: 'CASH', idempotencyKey: randomUUID() }, user(), f.scope);
  const deposit = (customerId: string) => runFinancialTransaction((tx) => recordCustomerAdvance(tx, { branchId: f.branch.id, userId: f.admin.id, customerId,
    amount: '50', currency: 'USD', businessDate: today(), paymentMethod: 'OTHER', boxId: f.cashUsd.id, requestId: randomUUID() }));
  const listed = async (monthsAgo: number, slice: 'customers-not-paid' | 'customers-paid' = 'customers-not-paid') =>
    ((await ReportRowsService.get(slice, month(monthsAgo), undefined, f.scope)).data.rows as Array<{ customer: { name: string } }>)
      .map((row) => row.customer.name).sort();

  beforeEach(async () => {
    f = await treasuryFixture();
    await runFinancialTransaction((tx) => TreasuryService.openBox(tx, { branchId: f.branch.id, userId: f.admin.id, boxId: f.cashUsd.id, countedBalance: '0', businessDate: today() }));
  }, 60000);
  afterEach(async () => { await f?.close(); }, 60000);

  it('drops payers from earlier months and holds a new customer until the next month', async () => {
    await owes('Never paid', 3);
    await owes('Added last month', 1);
    await owes('Added this month', 0);
    await pays((await owes('Paid a little today', 3)).debtId, '10');
    await pays((await owes('Paid everything today', 3)).debtId, '100');
    await deposit((await owes('Gave a deposit today', 3)).customerId);
    const refunded = await owes('Deposit handed back', 3);
    const advance = await deposit(refunded.customerId);
    await runFinancialTransaction((tx) => refundCustomerAdvance(tx, { advanceId: advance.id, customerId: refunded.customerId, branchId: f.branch.id,
      userId: f.admin.id, amount: '50', boxId: f.cashUsd.id, businessDate: today(), reason: 'Synthetic', requestId: randomUUID() }));
    const voided = await owes('Payment voided', 3);
    await pays(voided.debtId, '10');
    const payment = await f.db.payment.findFirstOrThrow({ where: { customerId: voided.customerId } });
    await f.db.paymentAllocation.updateMany({ where: { paymentId: payment.id }, data: { voidedAt: new Date() } });
    await f.db.payment.update({ where: { id: payment.id }, data: { voidedAt: new Date() } });

    const stillOwing = ['Deposit handed back', 'Never paid', 'Payment voided'];
    expect(await listed(2)).toEqual(stillOwing);
    expect(await listed(1)).toEqual(stillOwing);
    expect(await listed(0)).toEqual(['Added last month', ...stillOwing]);

    const paid = ['Gave a deposit today', 'Paid a little today', 'Paid everything today'];
    expect(await listed(0, 'customers-paid')).toEqual(paid);
    const notPaid = await ReportRowsService.get('customers-not-paid', month(0), undefined, f.scope);
    expect((notPaid.data.rows as Array<{ lastPaymentDate: string | null }>).map((row) => row.lastPaymentDate)).toEqual([null, null, null, null]);

    const review = await MonthlyReviewService.get(month(0), {}, f.scope);
    expect(review.data.customers.paidCount).toBe(paid.length);
    expect(review.data.customers.didNotPay.map((row) => row.name).sort()).toEqual(['Added last month', ...stillOwing]);
  }, 60000);
});
