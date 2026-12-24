// @vitest-environment jsdom
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { click, findButton, mount } from '../customers/test-dom';
import { depositRow, noActions } from './deposit-test-data';
import { depositMenu, DepositTable } from './DepositTable';
import type { DepositRow, DepositStatus } from './deposits.types';

let view: ReturnType<typeof mount>;
beforeEach(() => { view = mount(); });
afterEach(() => view.unmount());

const show = (rows: DepositRow[], props: { showCustomer?: boolean; onAction?: () => void } = {}) =>
  view.render(<MemoryRouter><DepositTable rows={rows} onAction={props.onAction ?? (() => {})} showCustomer={props.showCustomer} /></MemoryRouter>);
const texts = (selector: string) => Array.from(view.host.querySelectorAll(selector)).map((cell) => cell.textContent);
const column = (index: number) => texts(`tbody td:nth-child(${index})`);
const labels = (row: DepositRow) => depositMenu(row, () => {}).map((item) => item.label);

it('shows only customer, invoice, deposit, date and status', async () => {
  await show([depositRow()]);
  expect(texts('th')).toEqual(['Customer', 'Invoice', 'Deposit', 'Date', 'Status', 'Action']);
  expect(column(4)).toEqual(['24/12/2026']);
});

it('leaves the customer out on their own profile', async () => {
  await show([depositRow()], { showCustomer: false });
  expect(texts('th')).toEqual(['Invoice', 'Deposit', 'Date', 'Status', 'Action']);
});

it('names the invoice, or says there is none', async () => {
  await show([
    depositRow({ id: 'a', invoice: { orderId: 'o1', number: 'SO-104', label: 'Fridge', delivered: false } }),
    depositRow({ id: 'b' }),
    depositRow({ id: 'c', kind: 'OLD_PREPAID', invoice: { orderId: null, number: null, label: 'Oven', delivered: false } }),
  ]);
  expect(column(2)).toEqual(['SO-104 · Fridge', 'No invoice yet', 'Oven']);
  expect(view.host.querySelector('tbody a')?.getAttribute('href')).toBe('/sales-orders/o1');
});

it('does not promise an invoice for money already given back', async () => {
  await show([depositRow({ status: 'REFUNDED', invoice: null, left: '0.00', free: '0.00' })]);
  expect(column(2)).toEqual(['No invoice']);
});

it('adds what is left only when part was used', async () => {
  await show([
    depositRow({ id: 'a' }),
    depositRow({ id: 'b', status: 'PARTLY_USED', amount: '80.00', left: '30.00' }),
    depositRow({ id: 'c', currency: 'LBP', amount: '895000', left: '895000' }),
  ]);
  expect(column(3)).toEqual(['$200.00', '$80.00 · $30.00 left', '895,000 LBP']);
});

it('says what happened to each deposit', async () => {
  const statuses: DepositStatus[] = ['HELD', 'PARTLY_USED', 'USED', 'REFUNDED', 'VOIDED', 'REFUND_NOT_RECORDED'];
  await show(statuses.map((status) => depositRow({ id: status, status })));
  expect(column(5)).toEqual([
    'Held / محتفظ به', 'Partly used / مستعمل جزئيًا', 'Used / مستعمل', 'Refunded / مردود', 'Reversed / ملغى',
    'Cancelled, refund not recorded / ملغى دون تسجيل الرد',
  ]);
});

it('offers only what the server allows', () => {
  expect(labels(depositRow())).toEqual(['View / عرض']);
  expect(labels(depositRow({ can: { ...noActions, useOnInvoice: true, cancel: true } })))
    .toEqual(['View / عرض', 'Use on invoice / استعمال على فاتورة', 'Cancel and refund / إلغاء ورد المبلغ']);
  expect(labels(depositRow({ can: { ...noActions, removeFromInvoice: true } }))).toEqual(['View / عرض', 'Remove from invoice / إزالة من الفاتورة']);
  expect(labels(depositRow({ kind: 'OLD_PREPAID', can: { ...noActions, deliver: true, convert: true } })))
    .toEqual(['View / عرض', 'Mark delivered / تم التسليم', 'Convert / تحويل']);
  expect(labels(depositRow({ status: 'REFUND_NOT_RECORDED', can: { ...noActions, cancel: true } }))).toEqual(['View / عرض', 'Record the refund / تسجيل الرد']);
});

it('tells the page which action was picked on which row', async () => {
  const onAction = vi.fn(), row = depositRow({ can: { ...noActions, cancel: true } });
  await show([row], { onAction });
  await click('Actions for the deposit of Rami Haddad', view.host.querySelector('table')!);
  expect(findButton('Cancel and refund')).toBeDefined();
  await click('Cancel and refund');
  expect(onAction).toHaveBeenCalledWith('cancel', row);
});
