import { describe, expect, it } from 'vitest';
import { foldSearch, matchesSearch } from '@shared/search-fold';
import type { TreasuryBox } from '../funds/funds-model';
import { dropAutoPayments, followCash } from '@shared/new-sale-model';
import { buildPhoneSalePayload, defaultBox, emptySale, phoneSaleProblems, productStock, saleBoxChoices, sourceOptions, type PhoneSale } from './new-sale-phone';

const box = (id: string, kind: string, currency: 'USD' | 'LBP', extra: Partial<TreasuryBox> = {}): TreasuryBox =>
  ({ id, branchId: 'shop', name: id, currency, kind, ownerUserId: null, isActive: true, keepers: [], ...extra });
const boxes = [
  box('my-usd', 'CUSTODY', 'USD', { ownerUserId: 'me' }),
  box('their-usd', 'CUSTODY', 'USD', { ownerUserId: 'them' }),
  box('drawer-usd', 'BRANCH_CASH', 'USD', { keepers: [{ userId: 'me', name: 'Me' }] }),
  box('safe-usd', 'BRANCH_CASH', 'USD'),
  box('drawer-lbp', 'BRANCH_CASH', 'LBP', { keepers: [{ userId: 'me', name: 'Me' }] }),
  box('bank-a', 'BANK', 'USD'),
  box('bank-b', 'BANK', 'USD'),
  box('wallet-usd', 'CHEQUE_WALLET', 'USD'),
  box('other-branch', 'BRANCH_CASH', 'USD', { branchId: 'warehouse', keepers: [{ userId: 'me', name: 'Me' }] }),
];
const staff = { userId: 'me', userName: 'Me', role: 'EMPLOYEE', branchId: 'shop' };
const admin = { ...staff, role: 'ADMIN' };

describe('M10 phone New sale: boxes', () => {
  it('offers staff their own cash box first, then the branch cash boxes they keep, in that currency and branch', () => {
    const choices = saleBoxChoices(boxes, staff, 'USD', 'CASH');
    expect(choices).toEqual([
      { id: 'my-usd', name: 'my-usd', isDefault: true },
      { id: 'drawer-usd', name: 'drawer-usd', isDefault: false },
    ]);
    expect(defaultBox(choices)).toBe('my-usd');
    // No LBP custody yet: the PC makes it on the first receipt.
    expect(saleBoxChoices(boxes, staff, 'LBP', 'CASH')).toEqual([
      { id: 'custody:me:shop:LBP', name: 'My cash · LBP', isDefault: true },
      { id: 'drawer-lbp', name: 'drawer-lbp', isDefault: false },
    ]);
  });

  it('lets an admin pick any branch cash box but never another user\'s custody', () => {
    const ids = (saleBoxChoices(boxes, { ...admin, userId: 'boss' }, 'USD', 'CASH') as { id: string }[]).map((choice) => choice.id);
    expect(ids).toEqual(['custody:boss:shop:USD', 'drawer-usd', 'safe-usd']);
  });

  it('falls back to a kept branch box when your own box is closed, and explains when there is none', () => {
    const closed = boxes.map((item) => (item.id === 'my-usd' ? { ...item, isActive: false } : item));
    expect(defaultBox(saleBoxChoices(closed, staff, 'USD', 'CASH'))).toBe('drawer-usd');
    const nothing = closed.filter((item) => item.id !== 'drawer-usd');
    expect(saleBoxChoices(nothing, staff, 'USD', 'CASH')).toEqual({ problem: expect.stringMatching(/No cash box/) });
    expect(defaultBox(saleBoxChoices(nothing, staff, 'USD', 'CASH'))).toBe('');
  });

  it('sends card and transfer to the PC\'s default bank box; only an admin may pick another', () => {
    expect(saleBoxChoices(boxes, staff, 'USD', 'CARD')).toEqual([{ id: 'bank-default:shop:USD', name: 'Shop bank box', isDefault: true }]);
    expect((saleBoxChoices(boxes, admin, 'USD', 'BANK_TRANSFER') as { id: string }[]).map((choice) => choice.id))
      .toEqual(['bank-default:shop:USD', 'bank-a', 'bank-b']);
    expect(saleBoxChoices(boxes, staff, 'LBP', 'CARD')).toEqual({ problem: expect.stringMatching(/No active LBP bank box/) });
  });

  it('puts a cheque in the cheque wallet, made on first use', () => {
    expect(saleBoxChoices(boxes, staff, 'USD', 'CHECK')).toEqual([{ id: 'wallet-usd', name: 'wallet-usd', isDefault: true }]);
    expect(saleBoxChoices(boxes, staff, 'LBP', 'CHECK')).toEqual([{ id: 'cheque-wallet:shop:LBP', name: 'Cheque wallet LBP', isDefault: true }]);
  });
});

describe('M10 phone New sale: stock and checks', () => {
  const stock = productStock({ branchQuantities: [{ branchId: 'shop', name: 'Shop', quantity: 0 }, { branchId: 'warehouse', name: 'Warehouse', quantity: 5 }, { branchId: 'b2', quantity: -2 }] }, { b2: 'Branch 2' });

  it('reads stock per place and never shows less than zero', () => {
    expect(stock).toEqual([
      { id: 'shop', name: 'Shop', quantity: 0 },
      { id: 'warehouse', name: 'Warehouse', quantity: 5 },
      { id: 'b2', name: 'Branch 2', quantity: 0 },
    ]);
  });

  it('offers selling from another place on a quick sale, and transfer first or waiting only on an invoice', () => {
    expect(sourceOptions('QUICK', 'shop', stock, 2)).toEqual([
      { stockSource: 'HERE', stockBranchId: null },
      { stockSource: 'FROM_BRANCH', stockBranchId: 'warehouse' },
    ]);
    expect(sourceOptions('INVOICE', 'shop', stock, 2).map((option) => option.stockSource)).toEqual(['HERE', 'FROM_BRANCH', 'TRANSFER', 'WAITING']);
  });

  const sale = (patch: Partial<PhoneSale>): PhoneSale => ({
    ...emptySale('2026-12-16'),
    customerName: '',
    payments: [],
    lines: [{ key: 'l1', productId: 'p1', name: 'Fridge', sku: 'F1', trackStock: true, quantity: 2, unitPrice: '20.00', stockSource: 'HERE', stockBranchId: null }],
    ...patch,
  });

  it('starts a quick sale with an automatic cash payment that follows the total and is never sent', () => {
    const fresh = emptySale('2026-12-16');
    expect(fresh.payments).toEqual([expect.objectContaining({ method: 'CASH', currency: 'USD', auto: true, boxId: '' })]);
    const sold = followCash({ ...fresh, lines: sale({}).lines });
    expect(sold.payments[0]!.amount).toBe('40.00');
    expect(buildPhoneSalePayload({ ...sold, customerName: '' }, 'key-1', 0).payments[0]).not.toHaveProperty('auto');
    expect(dropAutoPayments({ ...sold, mode: 'INVOICE' }).payments).toEqual([]);
  });

  it('opens an old saved draft unchanged: a payment without auto is the cashier\'s own', () => {
    const old = sale({ payments: [{ key: 'p', method: 'CASH', currency: 'USD', amount: '15.00', boxId: 'my-usd' }] });
    expect(followCash(old)).toBe(old);
  });

  it('never lets sellable stock go below zero: selling more than the place holds is a problem', () => {
    const problems = phoneSaleProblems(sale({ payments: [{ key: 'p', method: 'CASH', currency: 'USD', amount: '40.00', boxId: 'my-usd' }] }), 89500, false, { p1: stock }, 'shop');
    expect(problems).toEqual(['Only 0 of Fridge here. Make an invoice to wait for stock.']);
  });

  it('accepts a quick sale split into USD and LBP at today\'s rate', () => {
    const split = sale({
      lines: [{ key: 'l1', productId: 'p1', name: 'Fridge', sku: 'F1', trackStock: true, quantity: 2, unitPrice: '20.00', stockSource: 'FROM_BRANCH', stockBranchId: 'warehouse' }],
      payments: [
        { key: 'a', method: 'CASH', currency: 'USD', amount: '20.00', boxId: 'my-usd' },
        { key: 'b', method: 'CASH', currency: 'LBP', amount: '1790000', boxId: 'drawer-lbp' },
      ],
    });
    expect(phoneSaleProblems(split, 89500, false, { p1: stock }, 'shop')).toEqual([]);
    expect(phoneSaleProblems(split, 0, false, { p1: stock }, 'shop')).toContain('Set today\'s exchange rate first.');
    const payload = buildPhoneSalePayload(split, 'key-1', 89500);
    expect(payload).not.toHaveProperty('confirmBelowMinimumPrice');
    expect(buildPhoneSalePayload({ ...split, confirmBelowMinimum: true }, 'key-1', 89500).confirmBelowMinimumPrice).toBe(true);
    // The rate the phone used goes with the sale: the PC keeps it if it was in force that day, even after a change.
    expect(payload.paymentRate).toBe('89500');
    expect(buildPhoneSalePayload({ ...split, payments: split.payments.slice(0, 1) }, 'key-2', 89500).paymentRate).toBeUndefined();
    expect(payload).toMatchObject({
      idempotencyKey: 'key-1',
      mode: 'QUICK',
      salesChannel: 'SHOP_DIRECT',
      customerId: null,
      items: [{ productId: 'p1', quantity: 2, unitPrice: '20.00', stockSource: 'FROM_BRANCH', stockBranchId: 'warehouse' }],
      payments: [
        { method: 'CASH', currency: 'USD', amount: '20.00', boxId: 'my-usd' },
        { method: 'CASH', currency: 'LBP', amount: '1790000', boxId: 'drawer-lbp' },
      ],
    });
  });

  it('keeps staff to quick sales paid in full; an admin invoice may leave a debt with a due date', () => {
    const invoice = sale({ mode: 'INVOICE', customerId: 'c1', customerName: 'Mira', lines: [{ key: 'l1', productId: 'p1', name: 'Fridge', sku: 'F1', trackStock: true, quantity: 2, unitPrice: '20.00', stockSource: 'WAITING', stockBranchId: null }] });
    expect(phoneSaleProblems(invoice, 89500, false, { p1: stock }, 'shop')).toContain('Only an accountant or an admin makes invoices.');
    expect(phoneSaleProblems(invoice, 89500, true, { p1: stock }, 'shop')).toEqual(['Set the due date for what is left.']);
    expect(phoneSaleProblems({ ...invoice, debtDueDate: '2027-01-16' }, 89500, true, { p1: stock }, 'shop')).toEqual([]);
    expect(phoneSaleProblems(sale({}), 89500, false, { p1: [{ id: 'shop', name: 'Shop', quantity: 5 }] }, 'shop')).toEqual(['A quick sale is paid in full now.']);
  });
});

describe('Arabic-tolerant search (same folding as the PC)', () => {
  it('folds hamza, alef maqsura, teh marbuta and tashkeel', () => {
    expect(foldSearch('أَحْمَد إبراهيم آمنة مصطفى')).toBe('احمد ابراهيم امنه مصطفي');
  });
  it('matches every word against name, code or phone digits', () => {
    expect(matchesSearch('فاطمه 789', { name: 'فاطمة', phone: '03 456 789' })).toBe(true);
    expect(matchesSearch('03-456-789', { name: 'x', phone: '03 456 789' })).toBe(true);
    expect(matchesSearch('سمير', { name: 'فاطمة', phone: '03 456 789' })).toBe(false);
  });
});
