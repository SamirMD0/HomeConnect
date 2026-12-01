import { describe, expect, it } from 'vitest';
import type { PurchaseRead } from '@shared/lookup-contracts';
import {
  balanceView,
  billStatus,
  chipQuery,
  purchaseRow,
  sortParams,
  paidProgress,
  supplierRow,
  tabFromParam,
} from './supplier-model';
import { statementText } from '../customers/customer-model';

describe('suppliers hub', () => {
  it('only filters what the PC filters (archived)', () => {
    expect(chipQuery('all')).toEqual({});
    expect(chipQuery('archived')).toEqual({ isActive: 'false' });
  });

  it('maps sorts to the PC list params', () => {
    expect(sortParams('name')).toEqual({ sortBy: 'name', sortOrder: 'asc' });
    expect(sortParams('balance')).toEqual({ sortBy: 'balance', sortOrder: 'desc' });
    expect(sortParams('newest')).toEqual({ sortBy: 'createdAt', sortOrder: 'desc' });
  });

  it('shows we-owe amber, credit green, settled plain', () => {
    expect(balanceView('120.50')).toEqual({ label: 'We owe', amount: '$120.50', tone: 'warning' });
    expect(balanceView('-40.00')).toEqual({ label: 'Credit in our favour', amount: '$40.00', tone: 'success' });
    expect(balanceView('0.00').label).toBe('Settled');
  });

  it('builds the row meta from company and phone, with an archived pill', () => {
    const row = supplierRow({ companyName: 'Acme SARL', phone: '03 123456', balance: '-5.00', isActive: false });
    expect(row.meta).toBe('Acme SARL · 03 123456 · credit');
    expect(row.amount).toBe('$5.00');
    expect(row.amountTone).toBe('success');
    expect(row.pill).toEqual({ label: 'Archived', tone: 'neutral' });
    expect(supplierRow({ companyName: null, phone: '', balance: '10.00', isActive: true }).meta).toBe('No contact');
  });
});

describe('supplier profile', () => {
  it('shows the paid share of billed with the PC totals, credits as a chip', () => {
    const progress = paidProgress({ totalOwed: '52611.21', totalPaid: '37928.00', totalCredit: '0.00', balance: '14683.21' });
    expect(progress.legend).toBe('Paid $37,928.00 of $52,611.21 billed');
    expect(progress.ratio).toBeCloseTo(0.72, 2);
    expect(progress.credits).toBeUndefined();
    expect(paidProgress({ totalOwed: '100', totalPaid: '0', totalCredit: '25', balance: '75' }).credits).toBe('Credits $25.00');
    expect(paidProgress({ totalOwed: '0', totalPaid: '0', totalCredit: '0', balance: '0' }).ratio).toBe(0);
  });

  it('describes a purchase row', () => {
    const purchase: PurchaseRead = {
      id: 'p1',
      receiptNumber: 'R-17',
      transactionDate: '2026-03-04',
      amount: '75.00',
      description: 'Cables',
      status: 'REMOVED',
      supplierReceivingId: 'rcv',
    };
    const row = purchaseRow(purchase);
    expect(row.title).toBe('Receipt R-17');
    expect(row.meta).toContain('Removed');
    expect(row.meta).toContain('Stock received');
    expect(row.amount).toBe('$75.00');
    expect(row.muted).toBe(true);
  });

  it('marks a bill matched when it links to a purchase or a payment', () => {
    expect(billStatus({ supplierReceivingId: null, supplierTransactionId: null }).label).toBe('Not matched');
    expect(billStatus({ supplierReceivingId: 'r', supplierTransactionId: null }).label).toBe('Matched');
    expect(billStatus({ supplierReceivingId: null, supplierTransactionId: 't' }).label).toBe('Matched');
  });

  it('opens the tab named in the route, purchases by default', () => {
    expect(tabFromParam('bills')).toBe('bills');
    expect(tabFromParam('nope')).toBe('purchases');
    expect(tabFromParam(undefined)).toBe('purchases');
  });
});

describe('statement row titles', () => {
  const entry = (type: string, description: string, reference: string | null) => ({ type, description, reference });
  it('leads supplier rows with the entry type and keeps the reference', () => {
    expect(statementText(entry('SUPPLIER_DEBT', '41003292', '41003292'), 'supplier')).toEqual({ title: 'Bill 41003292' });
    expect(statementText(entry('SUPPLIER_DEBT', '41003292', null), 'supplier')).toEqual({ title: 'Bill 41003292' });
    expect(statementText(entry('SUPPLIER_PAYMENT', '', null), 'supplier')).toEqual({ title: 'Payment' });
    expect(statementText(entry('SUPPLIER_CREDIT', 'Returned 2 fans', 'CN-4'), 'supplier')).toEqual({ title: 'Credit note CN-4', meta: 'Returned 2 fans' });
  });
  it('keeps customer descriptions and only types bare numbers', () => {
    expect(statementText(entry('DEBT', 'Fridge', 'INV-1042'))).toEqual({ title: 'Fridge', meta: 'INV-1042' });
    expect(statementText(entry('DEBT', '1042', null))).toEqual({ title: 'Debt 1042' });
    expect(statementText(entry('DEBT', 'Opening balance — import X.csv', null))).toEqual({ title: 'Opening balance' });
  });
});
