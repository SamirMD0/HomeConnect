import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { BoxSelect } from './ExtrasUI';
import { chequeActions, ChequePhotos, isOverdue } from './ChequesPage';
import { ExchangeDetail } from './ExchangeDetailPage';
import { recordableCategories } from './ExpenseNewPage';
import { HeldFunds } from './NativeBalances';
import type { CashBox } from './types';
import type { ChequeRecord, CurrencyExchangeRecord, ExpenseCategory } from './extras-types';
const render = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
describe('treasury extra screens', () => {
  it('never offers owner withdrawals or capital to accountants in the expense form', () => {
    const categories = [
      { id: 'rent', nameEn: 'Rent', nameAr: 'إيجار', kind: 'EXPENSE', isActive: true },
      { id: 'old', nameEn: 'Old', nameAr: 'قديم', kind: 'EXPENSE', isActive: false },
      { id: 'draw', nameEn: 'Owner withdrawal', nameAr: 'سحب المالك', kind: 'OWNER_WITHDRAWAL', isActive: true },
      { id: 'capital', nameEn: 'Capital added', nameAr: 'رأس مال', kind: 'CAPITAL_IN', isActive: true },
    ] as ExpenseCategory[];
    expect(recordableCategories(categories, false).map((row) => row.id)).toEqual(['rent']);
    expect(recordableCategories(categories, true).map((row) => row.id)).toEqual(['rent', 'draw', 'capital']);
  });
  it('excludes wallets and other currencies from ordinary money choices', () => {
    const boxes = [
      {
        id: 'wallet',
        name: 'Cheque wallet',
        kind: 'CHEQUE_WALLET',
        currency: 'USD',
        isActive: true,
      },
      { id: 'bank', name: 'Chosen bank', kind: 'BANK', currency: 'USD', isActive: true },
      { id: 'lbp', name: 'LBP bank', kind: 'BANK', currency: 'LBP', isActive: true },
    ] as CashBox[];
    const html = render(<BoxSelect boxes={boxes} currency="USD" value="" onChange={() => {}} />);
    expect(html).toContain('Chosen bank');
    expect(html).not.toContain('Cheque wallet');
    expect(html).not.toContain('LBP bank');
  });
  it('keeps advance and return credit separate, including native LBP', () => {
    const html = render(
      <HeldFunds advance={{ USD: '30.00', LBP: '895000' }} credit={{ USD: '15.00', LBP: '0' }} />
    );
    expect(html).toContain('Advance held');
    expect(html).toContain('Return credit');
    expect(html).toContain('30.00 USD');
    expect(html).toContain('895,000 LBP');
    expect(html).toContain('15.00 USD');
  });
  it('only offers the decisions the cheque state allows', () => {
    expect(chequeActions({ direction: 'IN', status: 'ON_HAND' })).toEqual(['deposit', 'return', 'bounce']);
    expect(chequeActions({ direction: 'IN', status: 'DEPOSITED' })).toEqual(['clear', 'bounce']);
    expect(chequeActions({ direction: 'OUT', status: 'ISSUED' })).toEqual(['clear', 'bounce', 'cancel']);
    expect(chequeActions({ direction: 'IN', status: 'CLEARED' })).toEqual([]);
    expect(isOverdue({ status: 'DEPOSITED', dueDate: '2020-01-02' })).toBe(true);
    expect(isOverdue({ status: 'CLEARED', dueDate: '2020-01-02' })).toBe(false);
  });
  it('offers to load each cheque photo side the PC holds, and says when there are none', () => {
    const base = { id: 'c', number: 'TEST-002', amount: '50.00', currency: 'USD' } as ChequeRecord;
    const both = render(<ChequePhotos cheque={{ ...base, photos: [{ side: 'FRONT' }, { side: 'BACK' }] }} />);
    expect(both).toContain('Front /');
    expect(both).toContain('Back /');
    expect(both.match(/Load photo/g)).toHaveLength(2);
    const back = render(<ChequePhotos cheque={{ ...base, photos: [{ side: 'BACK' }] }} />);
    expect(back).not.toContain('Front /');
    expect(render(<ChequePhotos cheque={base} />)).toContain('No cheque photos');
  });
  it('links both single-currency exchange vouchers and displays saved rates', () => {
    const exchange = {
      id: 'x',
      businessDate: '2026-12-09',
      createdBy: { fullName: 'Demo admin' },
      fromBox: { name: 'USD cash' },
      toBox: { name: 'LBP cash' },
      fromAmount: '100.00',
      toAmount: '9000000',
      fromCurrency: 'USD',
      toCurrency: 'LBP',
      rateUsed: '90000',
      officialRate: '89500',
      gainUsd: '0.56',
      reason: 'Example exchange',
      reversedAt: null,
      vouchers: [
        {
          id: 'out',
          number: 'PAY-1',
          sourceDirection: 'OUT',
          type: 'PAYMENT',
          status: 'POSTED',
          amount: '100',
          currency: 'USD',
          businessDate: '2026-12-09',
        },
        {
          id: 'in',
          number: 'REC-1',
          sourceDirection: 'IN',
          type: 'RECEIPT',
          status: 'POSTED',
          amount: '9000000',
          currency: 'LBP',
          businessDate: '2026-12-09',
        },
      ],
    } as CurrencyExchangeRecord;
    const html = render(<ExchangeDetail exchange={exchange} />);
    expect(html).toContain('/treasury/vouchers/out');
    expect(html).toContain('/treasury/vouchers/in');
    expect(html).toContain('89500');
    expect(html).toContain('09/12/2026');
    expect(html).toContain('0.56 USD');
  });
});
