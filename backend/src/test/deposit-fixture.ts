import { randomUUID } from 'node:crypto';
import type { Currency, CustomerAdvance, SalesOrder, SalesOrderFulfillmentStatus } from '@prisma/client';
import { todayInBusinessTimezone } from '../features/financial/domain/business-date';
import { DebtsService } from '../features/financial/debts/debts.service';
import { runFinancialTransaction } from '../features/financial/infrastructure/transaction';
import { decideIncomingCheque } from '../features/treasury/cheques';
import { customerAdvanceBalances, recordCustomerAdvance, type ReceiveAdvanceCommand } from '../features/treasury/customer-advances';
import { treasuryFixture } from './treasury-fixture';

/** One customer in a treasury fixture branch, with short helpers for sales and deposits. */
export async function depositFixture() {
  const f = await treasuryFixture();
  const today = todayInBusinessTimezone(), day = new Date(`${today}T00:00:00Z`);
  const customer = async (name = 'Synthetic deposit customer') =>
    (await f.db.customer.create({ data: { branchId: f.branch.id, name, phone: randomUUID(), createdBy: f.admin.id } })).id;
  const customerId = await customer();
  await f.db.exchangeRate.create({ data: { fromCurrency: 'USD', toCurrency: 'LBP', rate: '89500', effectiveFrom: day, createdById: f.admin.id } });

  const receive = (amount: string, extra: Partial<ReceiveAdvanceCommand> = {}): Promise<CustomerAdvance> =>
    runFinancialTransaction(tx => recordCustomerAdvance(tx, { branchId: f.branch.id, userId: f.employee.id, customerId, amount, currency: 'USD',
      businessDate: today, paymentMethod: 'CASH', requestId: randomUUID(), ...extra }));

  return {
    ...f, today, customerId, customer, receive,
    /** A sale with its linked debt, as confirming one makes; a draft has none. */
    async order(status: SalesOrderFulfillmentStatus, total: string, owner = customerId): Promise<SalesOrder> {
      const debt = status === 'DRAFT' ? null : await f.db.debt.create({ data: { branchId: f.branch.id, customerId: owner, description: 'Synthetic sale',
        originalAmount: total, baseOriginalAmount: total, dueDate: day, createdById: f.admin.id } });
      const sale = await f.db.salesOrder.create({ data: { branchId: f.branch.id, customerId: owner, orderNumber: `SO-${randomUUID()}`, salesChannel: 'SHOP_DIRECT',
        orderDate: day, itemsSubtotal: total, totalAmount: total, paidAmount: '0', remainingAmount: total, baseSubtotal: total, baseTotalAmount: total,
        basePaidAmount: '0', baseRemainingAmount: total, debtId: debt?.id ?? null, settlement: debt ? 'DEBT' : 'NONE', fulfillmentStatus: status, createdById: f.admin.id } });
      if (debt) await f.db.debt.update({ where: { id: debt.id }, data: { sourceSalesOrderId: sale.id } });
      return sale;
    },
    receiveCheque: (amount: string, salesOrderId?: string) => receive(amount, { paymentMethod: 'CHECK', ...(salesOrderId ? { salesOrderId } : {}),
      cheque: { number: randomUUID(), bankName: 'Synthetic bank', partyName: 'Synthetic drawer', issueDate: today, dueDate: today } }),
    async bounce(deposit: CustomerAdvance) {
      const cheque = await f.db.cheque.findUniqueOrThrow({ where: { paymentId: deposit.paymentId! } });
      await runFinancialTransaction(tx => decideIncomingCheque(tx, { branchId: f.branch.id, userId: f.admin.id, chequeId: cheque.id, action: 'BOUNCE',
        businessDate: today, reason: 'Synthetic bounce' }));
    },
    deliver: (sale: { id: string }) => f.db.salesOrder.update({ where: { id: sale.id }, data: { fulfillmentStatus: 'DELIVERED', deliveredAt: day } }),
    async owed(sale: { id: string }) {
      const { debtId } = await f.db.salesOrder.findUniqueOrThrow({ where: { id: sale.id } });
      return (await DebtsService.getDebt(debtId!)).remainingBalance;
    },
    /** Money held and not on any invoice. */
    async heldUnused(currency: Currency = 'USD') {
      return (await runFinancialTransaction(tx => customerAdvanceBalances(tx, customerId, f.admin.id, f.scope))).held[currency];
    },
    receiptVouchers: () => f.db.treasuryVoucher.count({ where: { branchId: f.branch.id, type: 'RECEIPT' } }),
    uses: (advanceId: string) => f.db.customerAdvanceApplication.count({ where: { advanceId, voidedAt: null } }),
    async close() {
      await f.db.exchangeRate.deleteMany({ where: { createdById: f.admin.id } });
      await f.close();
    },
  };
}
export type DepositFixture = Awaited<ReturnType<typeof depositFixture>>;
