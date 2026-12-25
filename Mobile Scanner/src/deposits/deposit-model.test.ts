import { describe, expect, it } from 'vitest';
import type { DepositRow } from '@shared/deposits';
import { addDepositRoute, busyDeposits, depositPayload, extraText, receiptBoxes, refundBoxes, rowActions, type DepositForm } from './deposit-model';

const can = { useOnInvoice: true, removeFromInvoice: true, cancel: true, deliver: false, convert: false };
const row = { kind: 'DEPOSIT', id: 'd1', branchId: 'a', customer: { id: 'c', name: 'Mira', phone: '12345678' }, invoice: null, amount: '200.00', left: '200.00', free: '200.00',
  currency: 'USD', date: '2026-12-20', status: 'HELD', imported: false, refund: { USD: '200.00' }, can } as DepositRow;
const old = { ...row, kind: 'OLD_PREPAID', can: { useOnInvoice: false, removeFromInvoice: false, cancel: true, deliver: true, convert: true } } as DepositRow;
const queued = (type: string, payload: object, local_status = 'queued') => ({ type, payload: JSON.stringify(payload), local_status }) as never;

describe('what a deposit row offers', () => {
  it('lets only an admin remove or refund', () => {
    expect(rowActions(row, { admin: true, cloud: true, busy: false })).toEqual(['use', 'remove', 'cancel']);
    expect(rowActions(row, { admin: false, cloud: true, busy: false })).toEqual(['use']);
  });
  it('offers nothing while an earlier action is waiting', () => {
    expect(rowActions(row, { admin: true, cloud: true, busy: true })).toEqual([]);
  });
  it('offers Mark delivered and Convert on the shop Wi-Fi only', () => {
    expect(rowActions(old, { admin: true, cloud: false, busy: false })).toEqual(['deliver', 'convert', 'cancel']);
    expect(rowActions(old, { admin: true, cloud: true, busy: false })).toEqual(['cancel']);
  });
});

describe('deposits with work still waiting', () => {
  it('counts each kind of action until the PC has answered', () => {
    const rows = [queued('deposit.use', { depositId: 'a' }), queued('deposit.release', { depositId: 'b' }, 'claimed'), queued('deposit.cancel', { depositId: 'c' }, 'sent'),
      queued('deposit.cancel_old', { prepaidId: 'd' }), queued('deposit.create', { customerId: 'e' })];
    expect([...busyDeposits(rows, null)].sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(busyDeposits([queued('deposit.use', { depositId: 'a' }, 'applied'), queued('deposit.cancel', { depositId: 'c' }, 'refused')], null).size).toBe(0);
  });
  it("keeps a deposit waiting after the PC answered, until the phone has read its new figures", () => {
    const answered = [{ ...(queued('deposit.cancel', { depositId: 'c' }, 'applied') as object), updated_at: '2026-12-25T10:00:00.000Z' }] as never;
    expect([...busyDeposits(answered, null)]).toEqual(['c']);
    // This sync brought the answer; the PC sends the changed deposit a moment later.
    expect([...busyDeposits(answered, '2026-12-25T10:00:01.000Z')]).toEqual(['c']);
    expect(busyDeposits(answered, '2026-12-25T10:00:20.000Z').size).toBe(0);
  });
  it('counts a deposit inside a waiting sale, and frees it when the sale is refused', () => {
    const sale = { deposits: [{ advanceId: 'a', amount: '50' }] };
    expect([...busyDeposits([queued('sales_order.new_sale', sale)], null)]).toEqual(['a']);
    expect(busyDeposits([queued('sales_order.new_sale', sale, 'refused')], null).size).toBe(0);
    expect(busyDeposits([queued('sales_order.new_sale', { items: [] })], null).size).toBe(0);
  });
});

describe('boxes a refund can be paid from', () => {
  const box = (id: string, extra: object = {}) => ({ id, branchId: 'a', name: id, currency: 'USD' as const, kind: 'BRANCH_CASH', ownerUserId: null, isActive: true, keepers: [], ...extra });
  it("never offers another person's own box, another branch or currency, or a closed box", () => {
    const boxes = [box('main'), box('bank', { kind: 'BANK' }), box('mine', { kind: 'CUSTODY', ownerUserId: 'me' }), box('theirs', { kind: 'CUSTODY', ownerUserId: 'other' }),
      box('b', { branchId: 'b' }), box('lbp', { currency: 'LBP' }), box('closed', { isActive: false })];
    expect(refundBoxes(boxes, { branchId: 'a', userId: 'me', currency: 'USD' }).map((item) => item.id).sort()).toEqual(['bank', 'main', 'mine']);
  });
});

describe('where a new deposit goes', () => {
  const box = (id: string, extra: object = {}) => ({ id, branchId: 'a', name: id, currency: 'USD' as const, kind: 'BANK', ownerUserId: null, isActive: true, keepers: [], ...extra });
  const boxes = [box('bank'), box('till', { kind: 'BRANCH_CASH' }), box('wallet', { kind: 'CHEQUE_WALLET' }), box('closed', { isActive: false }), box('b', { branchId: 'b' }), box('lbp', { currency: 'LBP' })];
  const at = { admin: true, branchId: 'a', currency: 'USD' as const };
  it('offers no box for cash: the PC puts it in your own cash', () => expect(receiptBoxes(boxes, { ...at, method: 'CASH' })).toEqual([]));
  it('offers bank boxes for card and transfer, and any money box for Other, to an admin', () => {
    expect(receiptBoxes(boxes, { ...at, method: 'CARD' }).map((item) => item.id)).toEqual(['bank']);
    expect(receiptBoxes(boxes, { ...at, method: 'OTHER' }).map((item) => item.id)).toEqual(['bank', 'till']);
  });
  it('offers staff no choice, which the PC would refuse', () => {
    for (const method of ['CASH', 'CARD', 'BANK_TRANSFER', 'OTHER'] as const) expect(receiptBoxes(boxes, { ...at, admin: false, method })).toEqual([]);
  });
});

describe('the Add deposit form', () => {
  it('says how much stays on the account when the deposit is above the invoice', () => {
    expect(extraText({ amount: '500', currency: 'USD' }, { balance: '300.00', currency: 'USD' })).toBe("The extra $200.00 stays on the customer's account.");
    expect(extraText({ amount: '1,300.10', currency: 'USD' }, { balance: '300.00', currency: 'USD' })).toContain('$1,000.10');
    expect(extraText({ amount: '300', currency: 'USD' }, { balance: '300.00', currency: 'USD' })).toBeNull();
    expect(extraText({ amount: '500', currency: 'LBP' }, { balance: '300.00', currency: 'USD' })).toBeNull();
    expect(extraText({ amount: 'x', currency: 'USD' }, { balance: '300.00', currency: 'USD' })).toBeNull();
    expect(extraText({ amount: '500', currency: 'USD' }, undefined)).toBeNull();
  });
  it('asks an admin for the box of an Other payment', () => {
    expect(() => depositPayload({ ...form, method: 'OTHER', boxId: null }, true)).toThrow('Choose the box.');
    expect(depositPayload({ ...form, method: 'OTHER', boxId: null }, false)).not.toHaveProperty('boxId');
  });
  it('opens for a known customer or for none', () => {
    expect(addDepositRoute('c')).toEqual({ pathname: '/(tabs)/sell/deposits/new', params: { customerId: 'c' } });
    expect(addDepositRoute()).toEqual({ pathname: '/(tabs)/sell/deposits/new', params: {} });
  });
  const form: DepositForm = { customerId: 'c', invoiceId: null, amount: '1,200.50', currency: 'USD', method: 'CASH', boxId: 'box', note: ' For the fridge ', date: '2026-12-20' };
  it('sends exactly what the PC accepts', () => {
    expect(depositPayload({ ...form, invoiceId: 'o' }, true)).toEqual({ customerId: 'c', amount: '1200.50', currency: 'USD', paymentMethod: 'CASH', boxId: 'box', salesOrderId: 'o', note: 'For the fridge', businessDate: '2026-12-20' });
    expect(depositPayload({ ...form, note: '', boxId: null }, true)).toEqual({ customerId: 'c', amount: '1200.50', currency: 'USD', paymentMethod: 'CASH', businessDate: '2026-12-20' });
  });
  it('sends a date only for an admin', () => {
    expect(depositPayload(form, false)).not.toHaveProperty('businessDate');
  });
  it('says what is missing', () => {
    expect(() => depositPayload({ ...form, customerId: null }, true)).toThrow('Choose the customer.');
    for (const amount of ['', '0', '0.00']) expect(() => depositPayload({ ...form, amount }, true)).toThrow('Enter the deposit amount.');
    expect(() => depositPayload({ ...form, amount: '1.234' }, true)).toThrow('at most 2 decimals');
  });
});
