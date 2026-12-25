// @vitest-environment jsdom
import { AxiosError } from 'axios';
import { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../services/api', () => ({ api }));
vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { formatDocumentMoney as formatMoney } from '../features/documents/components/DocumentMoney';
import { click, findButton, mount, settle, waitFor } from '../features/customers/test-dom';
import { buildPaymentChildView } from '../features/financial-ledger/components/LedgerPaymentChildRows';
import { PaymentReceiptPage } from './PaymentReceiptPage';

type Currency = 'USD' | 'LBP';
/** One payment taken in `paid`, against a debt kept in `owed`. */
const receipt = (paid: Currency, owed: Currency, over: object = {}) => {
  const figure = (currency: Currency) => (currency === 'USD' ? ['6.00', '4.00', '10.00'] : ['537000.00', '358000.00', '895000.00']);
  const [firstPaid, secondPaid, total] = figure(paid);
  const [firstOwed, secondOwed] = figure(owed);
  const allocation = (id: string, amount: string, paymentAmount: string) => ({
    id, targetType: 'DEBT', targetId: 'd1', obligationId: 'd1', description: `Debt line ${id}`, amount, currency: owed, paymentAmount, paymentCurrency: paid, exchangeRate: '89500.000000',
  });
  return {
    id: 'pay1', customer: { id: 'c1', name: 'Rami Haddad', phone: '03123456', address: null }, totalAmount: total, currency: paid, exchangeRate: '89500.000000',
    baseAmount: '10.00', paymentDate: '2026-12-02', paymentMethod: 'CASH', reference: 'R-9', notes: null, createdAt: '2026-12-02T08:00:00.000Z',
    receivedBy: { id: 'u1', name: 'Nour', username: 'nour' }, allocations: [allocation('a', firstOwed!, firstPaid!), allocation('b', secondOwed!, secondPaid!)],
    remainingBalances: [], voidedAt: null, voidReason: null, voidedBy: null, ...over,
  };
};
const business = { id: 'primary', shopName: 'Home Connect', address: 'Beirut', phone: '01', taxNumber: 'V', logoUrl: null, email: null, returnWindowDays: 14 };
const data = { receipt: receipt('USD', 'USD') as object, fail: 0 };
const httpError = (status: number) => new AxiosError('failed', 'ERR', undefined, {}, { status, data: { error: { message: 'Server says no' } } } as never);

let view: ReturnType<typeof mount>;
const text = () => document.body.textContent ?? '';
const open = async () => {
  await view.render(
    <MemoryRouter initialEntries={['/payments/pay1/receipt']}>
      <Routes><Route path="/payments/:paymentId/receipt" element={<PaymentReceiptPage />} /></Routes>
    </MemoryRouter>,
  );
  await settle(30);
};
const money = (field: string) => document.querySelector(`[data-api-field="${field}"]`)?.textContent ?? '';

beforeEach(() => {
  Object.assign(data, { receipt: receipt('USD', 'USD'), fail: 0 });
  api.get.mockReset().mockImplementation((url: string) => {
    if (url.includes('business')) return Promise.resolve({ data: { data: business } });
    if (data.fail) return Promise.reject(httpError(data.fail));
    return Promise.resolve({ data: { data: data.receipt } });
  });
  view = mount();
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

describe('allocations and receipt totals agree', () => {
  for (const [paid, owed] of [['USD', 'USD'], ['LBP', 'LBP'], ['USD', 'LBP']] as const) {
    it(`${paid} paid against a ${owed} debt`, async () => {
      const paper = receipt(paid, owed);
      data.receipt = paper;
      await open();
      await waitFor(() => expect(money('totalAmount')).not.toBe(''));
      expect(money('totalAmount')).toContain(formatMoney(paper.totalAmount, paid));
      expect(money('allocations.a.paymentAmount')).toContain(formatMoney(paper.allocations[0]!.paymentAmount, paid));
      expect(money('allocations.b.paymentAmount')).toContain(formatMoney(paper.allocations[1]!.paymentAmount, paid));

      // The ledger's payment line under the debt says the same money, each figure in its own currency.
      const line = buildPaymentChildView(
        { type: 'DEBT', id: 'd1', currency: owed } as never,
        {
          totalAmount: paper.totalAmount, currency: paid,
          allocations: paper.allocations.map((allocation) => ({ id: allocation.id, debtId: 'd1', targetType: 'DEBT', amount: allocation.amount })),
        } as never,
      );
      expect(line.parentAmount).toBe(owed === 'USD' ? '10.00' : '895000.00');
      expect(line.showTotalAmount).toBe(paid !== owed);
    });
  }
});

describe('the receipt screen', () => {
  it('heads the document with the customer, the reference and whether the money stands', async () => {
    await open();
    const header = document.querySelector('header.no-print, .no-print header')!;
    expect(header.textContent).toContain('Rami Haddad');
    expect(header.textContent).toContain('R-9');
    expect(header.textContent).toContain('Received');
  });

  it('says a voided payment is voided, on the shop day it was', async () => {
    data.receipt = receipt('USD', 'USD', { voidedAt: '2026-12-02T23:30:00.000Z', voidReason: 'Wrong customer' });
    await open();
    expect(document.querySelector('.no-print header, header.no-print')!.textContent).toContain('Voided');
    expect(document.querySelector('.receipt-void-metadata')!.textContent).toContain('03/12/2026');
  });

  it('offers a retry when it could not load, but not for a payment that is gone', async () => {
    data.fail = 404;
    await open();
    expect(text()).toContain('Receipt unavailable');
    expect(findButton('Retry / إعادة المحاولة')).toBeUndefined();
    view.unmount();
    view = mount();
    data.fail = 500;
    await open();
    await waitFor(() => expect(findButton('Retry / إعادة المحاولة')).toBeTruthy());
    data.fail = 0;
    await click('Retry / إعادة المحاولة');
    await waitFor(() => expect(text()).toContain('Debt line a'));
  });

  it('keeps a loaded receipt when a refresh fails, and drops one that is gone', async () => {
    await open();
    data.fail = 500;
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['payment-receipt'] }); });
    await settle(20);
    expect(text()).toContain('Debt line a');
    expect(text()).toContain('Could not refresh');
    data.fail = 404;
    await act(async () => { await view.client.invalidateQueries({ queryKey: ['payment-receipt'] }); });
    await settle(20);
    expect(text()).not.toContain('Debt line a');
  });
});
