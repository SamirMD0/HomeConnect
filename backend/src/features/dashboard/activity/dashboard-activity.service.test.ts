import { describe, expect, it } from 'vitest';
import { DashboardActivityService } from './dashboard-activity.service';

describe('DashboardActivityService', () => {
  it('merges domain activity newest first and caps the feed', () => {
    const records = {
      legacy: [], payments: [], debts: [], plans: [], supplierTransactions: [], serviceAudits: [], products: [], presets: [],
      serviceJobs: [{ id: 'j', jobNumber: 'S-1', customerId: 'c', customer: { name: 'Ali' }, createdAt: new Date('2026-08-01T10:00:00Z'), createdBy: { fullName: 'Admin' } }],
    };
    const result = DashboardActivityService.aggregate(records as never, 1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ module: 'service', actor: 'Admin', entityId: 'j' });
  });

  it('labels each row with the bell filter it belongs to and keeps its currency (M8)', () => {
    const at = (minute: number) => new Date(`2026-12-16T10:${String(minute).padStart(2, '0')}:00Z`);
    const actor = { fullName: 'Rana' };
    const decimal = (value: string) => ({ toFixed: () => value, toString: () => value });
    const records = {
      legacy: [], plans: [], serviceAudits: [], products: [], presets: [], serviceJobs: [],
      payments: [{ id: 'p', branchId: 'b', customerId: 'c', customer: { name: 'Ali' }, totalAmount: decimal('25.00'), currency: 'USD', createdAt: at(1), createdBy: actor }],
      debts: [{ id: 'd', branchId: 'b', customerId: 'c', customer: { name: 'Ali' }, originalAmount: decimal('90000'), currency: 'LBP', createdAt: at(2), createdBy: actor }],
      supplierTransactions: [
        { id: 's1', branchId: 'b', supplierId: 'x', supplier: { name: 'Sony' }, type: 'SUPPLIER_PAYMENT', amount: decimal('10.00'), currency: 'USD', createdAt: at(3), createdBy: actor },
        { id: 's2', branchId: 'b', supplierId: 'x', supplier: { name: 'Sony' }, type: 'SUPPLIER_DEBT', amount: decimal('40.00'), currency: 'USD', createdAt: at(4), createdBy: actor },
      ],
    };
    const items = DashboardActivityService.aggregate(records as never, 10).items;
    expect(items.map((item) => [item.kind, item.title, item.currency, item.route])).toEqual([
      ['supplier_debt', 'Debt to Sony', 'USD', '/suppliers/x'],
      ['supplier_payment', 'Payment to Sony', 'USD', '/suppliers/x'],
      ['customer_debt', 'Ali owes 90,000 LBP (new debt)', 'LBP', '/customers/c'],
      ['customer_payment', 'Ali paid $25.00', 'USD', '/customers/c'],
    ]);
  });

  it('names who paid, how much and the branch, and opens the customer from payment and debt rows (2.10.2)', () => {
    const at = (minute: number) => new Date(`2026-12-18T10:${String(minute).padStart(2, '0')}:00Z`);
    const actor = { fullName: 'Rana' };
    const decimal = (value: string) => ({ toFixed: () => value, toString: () => value });
    const records = {
      plans: [], serviceAudits: [], products: [], presets: [], serviceJobs: [], supplierTransactions: [], debts: [],
      payments: [
        { id: 'p1', branchId: 'b', branch: { name: 'Barja' }, customerId: 'c', customer: { name: 'Ahmad Khalil' }, totalAmount: decimal('150.00'), currency: 'USD', createdAt: at(3), createdBy: actor },
        { id: 'p2', branchId: 'b', branch: { name: 'Barja' }, customerId: null, customer: null, totalAmount: decimal('4500000.00'), currency: 'LBP', createdAt: at(2), createdBy: actor },
      ],
      legacy: [
        { id: 'l1', branchId: 'b', entityType: 'Payment', entityId: 'pay', action: 'VOIDED', createdAt: at(1), user: actor, details: { customerId: 'c' } },
        { id: 'l2', branchId: 'b', entityType: 'Payment', entityId: 'pay2', action: 'VOIDED', createdAt: at(0), user: actor, details: null },
      ],
    };
    const items = DashboardActivityService.aggregate(records as never, 10).items;
    expect(items.map((item) => [item.title, item.route])).toEqual([
      ['Ahmad Khalil paid $150.00 · Barja', '/customers/c'],
      ['Walk-in customer paid 4,500,000 LBP · Barja', '/ledger?view=payments'],
      ['Payment voided', '/customers/c'],
      ['Payment voided', '/ledger'],
    ]);
  });
});
