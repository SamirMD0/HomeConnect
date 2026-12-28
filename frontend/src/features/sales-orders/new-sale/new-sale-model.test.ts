import { describe, expect, it } from 'vitest';
import { buildNewSalePayload, depositAmounts, depositTotal, dropAutoPayments, dueIn, followCash, startCash, paidTotal, priceIn, saleProblems, saleTotal, suggestSource, todaysRate, type SaleDraft, type SaleLine } from './new-sale-model';

const rate = 89500;
const line = (overrides: Partial<SaleLine> = {}): SaleLine => ({ key: 'l1', productId: 'p1', name: 'Fridge', sku: 'F1', trackStock: true, quantity: 1, unitPrice: '100.00', stockSource: 'HERE', stockBranchId: null, ...overrides });
const draft = (overrides: Partial<SaleDraft> = {}): SaleDraft => ({ mode: 'QUICK', currency: 'USD', orderDate: '2027-01-04', customerId: null, salesChannel: 'SHOP_DIRECT',
  deliveryDate: '', deliveryFee: '0', deliveryAddress: '', debtDueDate: '', notes: '', lines: [line()],
  payments: [{ key: 'p', method: 'CASH', currency: 'USD', amount: '100.00', boxId: 'box' }], ...overrides });

describe('New sale page model', () => {
  it('adds USD and LBP cash at the day rate', () => {
    expect(saleTotal([line(), line({ quantity: 2, unitPrice: '5.50' })])).toBe(11100);
    expect(paidTotal([{ currency: 'USD', amount: '60' }, { currency: 'LBP', amount: '3580000' }], 'USD', rate)).toBe(10000);
    expect(paidTotal([{ currency: 'USD', amount: '1' }], 'LBP', rate)).toBe(8950000);
  });

  it('shows what is still due in the currency being taken', () => {
    expect(dueIn('USD', 4000, 'USD', rate)).toBe('40.00');
    expect(dueIn('LBP', 4000, 'USD', rate)).toBe('3580000');
    expect(dueIn('USD', 895000, 'LBP', rate)).toBe('0.10');
    expect(dueIn('LBP', 0, 'USD', rate)).toBe('0');
  });

  it('suggests here, then the place with the most, then waiting', () => {
    const stock = [{ id: 'shop', name: 'Shop', quantity: 1 }, { id: 'wh', name: 'Warehouse', quantity: 5 }, { id: 'b2', name: 'Branch 2', quantity: 2 }];
    expect(suggestSource(1, 'shop', stock)).toEqual({ stockSource: 'HERE', stockBranchId: null });
    expect(suggestSource(2, 'shop', stock)).toEqual({ stockSource: 'FROM_BRANCH', stockBranchId: 'wh' });
    expect(suggestSource(9, 'shop', stock)).toEqual({ stockSource: 'WAITING', stockBranchId: null });
  });

  it('converts a product price into the sale currency', () => {
    expect(priceIn('LBP', '10.00', 'USD', rate)).toBe('895000');
    expect(priceIn('USD', '895000', 'LBP', rate)).toBe('10.00');
    expect(priceIn('USD', '12.5', 'USD', rate)).toBe('12.50');
  });

  it('picks the latest rate already in effect', () => {
    expect(todaysRate([{ rate: '89000', effectiveFrom: '2026-01-01' }, { rate: '89500', effectiveFrom: '2026-06-01' }, { rate: '90000', effectiveFrom: '2099-01-01' }], new Date('2027-01-04'))).toBe(89500);
    expect(todaysRate([])).toBe(0);
  });

  it('keeps a quick sale paid in full and an invoice with a customer and due date', () => {
    expect(saleProblems(draft(), rate, false)).toEqual([]);
    expect(saleProblems(draft({ payments: [{ key: 'p', method: 'CASH', currency: 'USD', amount: '40', boxId: 'box' }] }), rate, false)).toContain('A quick sale is paid in full now.');
    expect(saleProblems(draft({ payments: [{ key: 'p', method: 'CASH', currency: 'USD', amount: '100', boxId: '' }] }), rate, false)).toContain('Every payment needs a box.');
    const invoice = draft({ mode: 'INVOICE', payments: [] });
    expect(saleProblems(invoice, rate, false)).toContain('Only an accountant or an admin makes invoices.');
    expect(saleProblems(invoice, rate, true)).toEqual(['Choose the customer for the invoice.', 'Set the due date for what is left.']);
    expect(saleProblems(draft({ lines: [line({ stockSource: 'WAITING' })] }), rate, true)).toContain('A quick sale leaves now. Make an invoice for stock that is not here.');
  });

  it('builds the PC request with each line source and each payment box', () => {
    const payload = buildNewSalePayload(draft({ mode: 'INVOICE', customerId: 'c1', debtDueDate: '2027-02-01', lines: [line({ stockSource: 'TRANSFER', stockBranchId: 'wh' }), line({ key: 'l2', productId: null, name: 'Cable', trackStock: false, stockSource: 'WAITING' })] }), 'key-12345678');
    expect(payload).toMatchObject({ idempotencyKey: 'key-12345678', mode: 'INVOICE', customerId: 'c1', debtDueDate: '2027-02-01', salesChannel: 'SHOP_DIRECT' });
    expect(payload.items).toEqual([
      { productId: 'p1', manualProductName: null, quantity: 1, unitPrice: '100.00', stockSource: 'TRANSFER', stockBranchId: 'wh' },
      { productId: null, manualProductName: 'Cable', quantity: 1, unitPrice: '100.00', stockSource: 'HERE', stockBranchId: null },
    ]);
    expect(payload.payments).toEqual([{ method: 'CASH', currency: 'USD', amount: '100.00', boxId: 'box' }]);
    expect(payload).not.toHaveProperty('paymentRate');
  });

  it('repeats a cheque number only when the box is ticked, in words an older PC also accepts', () => {
    const cheque = { number: '1', bankName: 'Audi', partyName: 'Rami', issueDate: '2027-01-04', dueDate: '2027-01-04' };
    const sent = (allowDuplicate?: boolean) => buildNewSalePayload(draft({ payments: [{ key: 'p', method: 'CHECK', currency: 'USD', amount: '100', boxId: 'w', cheque: { ...cheque, allowDuplicate } }] }), 'k').payments[0]!.cheque;
    expect(sent()).toEqual(cheque);
    expect(sent(false)).toEqual(cheque);
    expect(sent(true)).toEqual({ ...cheque, duplicateReason: 'Repeat cheque number confirmed' });
  });

  it('sends the rate the screen converted a split payment with, so the PC counts it the same way', () => {
    const split = draft({ payments: [{ key: 'p', method: 'CASH', currency: 'USD', amount: '50.00', boxId: 'box' }, { key: 'q', method: 'CASH', currency: 'LBP', amount: '4475000', boxId: 'lbp' }] });
    expect(buildNewSalePayload(split, 'key-12345678', 89500).paymentRate).toBe('89500');
    expect(buildNewSalePayload(split, 'key-12345678', 0)).not.toHaveProperty('paymentRate');
  });

  it('keeps an automatic cash payment on the total, and stops once the cashier types', () => {
    const empty = draft({ lines: [], payments: [] });
    const started = startCash(empty, 'a');
    expect(started.payments).toEqual([{ key: 'a', method: 'CASH', currency: 'USD', amount: '0.00', boxId: '', auto: true }]);
    const sold = followCash({ ...started, lines: [line({ quantity: 2 })] });
    expect(sold.payments[0]!.amount).toBe('200.00');
    expect(followCash(sold)).toBe(sold); // nothing changed: same object, no effect loop
    const typed = { ...sold, payments: [{ ...sold.payments[0]!, amount: '150', auto: false }] };
    expect(followCash({ ...typed, lines: [line({ quantity: 3 })] }).payments[0]!.amount).toBe('150');
    expect(startCash(typed, 'b')).toBe(typed); // existing payments are left alone
  });

  it('retargets the automatic payment when the currency changes and drops it for invoices', () => {
    const sold = followCash(startCash(draft({ payments: [] }), 'a'));
    const lbp = followCash({ ...sold, currency: 'LBP', lines: [line({ unitPrice: '8950000' })] });
    expect(lbp.payments[0]).toMatchObject({ currency: 'LBP', amount: '8950000', boxId: '' });
    expect(dropAutoPayments(sold).payments).toEqual([]);
    const manual = draft();
    expect(dropAutoPayments(manual)).toBe(manual);
  });

  it('never sends auto, and an empty automatic payment raises no warning before the first product', () => {
    const started = startCash(draft({ lines: [], payments: [] }), 'a');
    expect(buildNewSalePayload(followCash({ ...started, lines: [line()] }), 'key-12345678', 0).payments[0]).not.toHaveProperty('auto');
    expect(saleProblems(started, rate, false)).toEqual(['Add at least one product.']);
  });
});

describe('deposits in a New sale', () => {
  const deposit = (advanceId: string, free: string, currency: 'USD' | 'LBP' = 'USD') => ({ advanceId, currency, free });
  const auto = (amount: string) => [{ key: 'a', method: 'CASH' as const, currency: 'USD' as const, amount, boxId: amount === '0.00' ? '' : 'box', auto: true }];
  const with100 = (overrides: Partial<SaleDraft> = {}) => draft({ customerId: 'c1', deposits: [deposit('d1', '100.00')], ...overrides });

  it('uses no more than the total, in the order chosen', () => {
    const two = with100({ lines: [line({ unitPrice: '150.00' })], deposits: [deposit('d1', '100.00'), deposit('d2', '80.00')] });
    expect(depositAmounts(two, 0)).toEqual([{ advanceId: 'd1', cents: 10000 }, { advanceId: 'd2', cents: 5000 }]);
    expect(depositTotal({ ...two, lines: [line({ unitPrice: '60.00' })] }, 0)).toBe(6000);
  });

  it('converts at the day rate and rounds down, so the deposit always holds enough', () => {
    expect(depositTotal(with100({ deposits: [deposit('d1', '1000000', 'LBP')] }), rate)).toBe(1117);
    expect(depositTotal(with100({ currency: 'LBP', lines: [line({ unitPrice: '9000000' })], deposits: [deposit('d1', '10.01')] }), 89500)).toBe(89589500);
    expect(depositTotal(with100({ deposits: [deposit('d1', '1000000', 'LBP')] }), 0)).toBe(0);
  });

  it('makes automatic cash cover only the rest', () => {
    const quick = with100({ lines: [line({ unitPrice: '150.00' })], payments: auto('150.00') });
    expect(followCash(quick, 0).payments[0]!.amount).toBe('50.00');
    expect(startCash(with100({ lines: quick.lines, payments: [] }), 'a', 0).payments[0]!.amount).toBe('50.00');
  });

  it('accepts a quick sale the deposit pays in full, with no empty payment problem', () => {
    const quick = with100({ payments: auto('0.00') });
    expect(saleProblems(quick, 0, true)).toEqual([]);
    expect(buildNewSalePayload(quick, 'k')).toMatchObject({ deposits: [{ advanceId: 'd1', amount: '100.00' }], payments: [] });
  });

  it('asks for a due date only for what is left after the deposit', () => {
    expect(saleProblems(with100({ mode: 'INVOICE', payments: [] }), 0, true)).toEqual([]);
    expect(saleProblems(with100({ mode: 'INVOICE', payments: [], lines: [line({ unitPrice: '150.00' })] }), 0, true)).toEqual(['Set the due date for what is left.']);
  });

  it('refuses deposits with typed payments above the total, without a customer, or without a rate', () => {
    expect(saleProblems(with100(), 0, true)).toContain('Payments are more than the total. Give the change back and enter what you keep.');
    expect(saleProblems(with100({ customerId: null, payments: [] }), 0, true)).toEqual(['Choose the customer whose deposit is used.']);
    expect(saleProblems(with100({ payments: [], deposits: [deposit('d1', '9000000', 'LBP')] }), 0, true)).toContain("Set today's exchange rate first.");
  });

  it("sends the screen's rate with a deposit in the other currency, and only then", () => {
    const lbp = with100({ payments: [], deposits: [deposit('d1', '9000000', 'LBP')] });
    expect(buildNewSalePayload(lbp, 'k', 89500)).toMatchObject({ paymentRate: '89500' });
    expect(buildNewSalePayload(with100({ payments: [] }), 'k', 89500)).not.toHaveProperty('paymentRate');
  });

  it('sends no deposits key when none is used, and leaves out one that pays nothing', () => {
    expect(buildNewSalePayload(draft(), 'k')).not.toHaveProperty('deposits');
    const second = with100({ deposits: [deposit('d1', '100.00'), deposit('d2', '80.00')], payments: [] });
    expect(buildNewSalePayload(second, 'k').deposits).toEqual([{ advanceId: 'd1', amount: '100.00' }]);
  });
});
