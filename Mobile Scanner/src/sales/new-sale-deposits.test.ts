import { describe, expect, it } from 'vitest';
import type { DepositRow } from '@shared/deposits';
import { currentDeposits, depositAmounts, followCash, type SaleDeposit } from '@shared/new-sale-model';
import { usableDeposits } from '../deposits/deposit-model';
import { buildPhoneSalePayload, emptySale, lostDeposits, withCustomer, type PhoneSale } from './new-sale-phone';

const rate = 90000, key = 'key';
const d200: SaleDeposit = { advanceId: 'd1', currency: 'USD', free: '200.00' };
const ahmad = { customerId: 'c1', customerActionId: null, customerName: 'Ahmad' };
const sale: PhoneSale = followCash({
  ...emptySale('2026-12-24'), ...ahmad,
  lines: [{ key: 'l', productId: 'p', name: 'Fridge', sku: null, trackStock: false, quantity: 1, unitPrice: '500.00', stockSource: 'HERE' as const, stockBranchId: null }],
}, rate);
const withDeposit = followCash({ ...sale, deposits: [d200] }, rate);

describe('a deposit in New sale', () => {
  it('lowers the cash by the deposit', () => {
    expect(sale.payments[0]!.amount).toBe('500.00');
    expect(withDeposit.payments[0]!.amount).toBe('300.00');
  });
  it('sends the deposit with the sale, and nothing about deposits without one', () => {
    expect(buildPhoneSalePayload(withDeposit, key, rate).deposits).toEqual([{ advanceId: 'd1', amount: '200.00' }]);
    expect(buildPhoneSalePayload(sale, key, rate)).not.toHaveProperty('deposits');
  });
  it("uses an LBP deposit at today's rate", () => {
    const lbp = followCash({ ...sale, deposits: [{ advanceId: 'd2', currency: 'LBP' as const, free: '9000000' }] }, rate);
    expect(depositAmounts(lbp, rate)).toEqual([{ advanceId: 'd2', cents: 10000 }]);
    expect(lbp.payments[0]!.amount).toBe('400.00');
    expect(buildPhoneSalePayload(lbp, key, rate).deposits).toEqual([{ advanceId: 'd2', amount: '100.00' }]);
  });
});

describe('changing the customer of a sale', () => {
  it('drops the deposit when the customer changes or is removed, and takes the cash back to the full amount', () => {
    const other = withCustomer(withDeposit, { customerId: 'c2', customerActionId: null, customerName: 'Mira' });
    expect(other).toMatchObject({ customerId: 'c2', customerName: 'Mira', deposits: [] });
    expect(followCash(other, rate).payments[0]!.amount).toBe('500.00');
    expect(withCustomer(withDeposit, null)).toMatchObject({ customerId: null, customerActionId: null, customerName: '', deposits: [] });
    expect(withCustomer(withDeposit, { customerId: null, customerActionId: 'new', customerName: 'New' }).deposits).toEqual([]);
  });
  it('keeps it when the same customer is chosen again', () => expect(withCustomer(withDeposit, ahmad).deposits).toHaveLength(1));
});

describe('deposits a sale may use', () => {
  const row = { kind: 'DEPOSIT', id: 'd1', branchId: 'a', customer: { id: 'c1', name: 'Ahmad', phone: '' }, free: '200.00', currency: 'USD', can: { useOnInvoice: true } } as DepositRow;
  const context = { customerId: 'c1', branchId: 'a', busy: new Set<string>() };
  it("offers this customer's free deposits of this branch", () => {
    expect(usableDeposits([row], context)).toEqual([row]);
    const not = [{ ...row, branchId: 'b' }, { ...row, customer: { ...row.customer, id: 'c2' } }, { ...row, kind: 'OLD_PREPAID' }, { ...row, free: '0.00' }, { ...row, can: { ...row.can, useOnInvoice: false } }] as DepositRow[];
    expect(usableDeposits(not, context)).toEqual([]);
  });
  it('leaves out a deposit already in a waiting action', () => expect(usableDeposits([row], { ...context, busy: new Set(['d1']) })).toEqual([]));
});

describe('a chosen deposit that changes before the sale is saved', () => {
  const row = { id: 'd1', free: '120.00', currency: 'USD' } as DepositRow;
  it('follows what is left of it, and so does the cash', () => {
    const next = currentDeposits(withDeposit, [row]);
    expect(next.deposits).toEqual([{ ...d200, free: '120.00' }]);
    expect(followCash(next, rate).payments[0]!.amount).toBe('380.00');
    expect(currentDeposits(next, [row])).toBe(next);
  });
  it('stops the sale while a chosen deposit is gone, but not when deposits could not be loaded', () => {
    expect(currentDeposits(withDeposit, [])).toBe(withDeposit);
    expect(lostDeposits(withDeposit, [])).toEqual([d200]);
    expect(lostDeposits(withDeposit, [row])).toEqual([]);
    expect(lostDeposits(withDeposit, undefined)).toEqual([]);
    expect(currentDeposits(withDeposit, undefined)).toBe(withDeposit);
    expect(lostDeposits(sale, [])).toEqual([]);
  });
});
