// @vitest-environment jsdom
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn(), request: vi.fn() } }));
vi.mock('../../services/api', () => ({ api }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'ADMIN' } }) }));

import { DepositsPage } from '../../pages/DepositsPage';
import { getRecordBranch } from '../branches/scope/branch-scope-store';
import { CREATE_NEEDS_BRANCH } from '../branches/scope/branch-ui';
import { branchScope, click, dialog, findButton, mount, settle, type, waitFor } from '../customers/test-dom';
import { depositPage, depositRow, noActions } from './deposit-test-data';
import type { DepositPage } from './deposits.types';

let view: ReturnType<typeof mount>;
let answer: DepositPage;
const row = depositRow({ branchId: 'b2', invoice: { orderId: 'o1', number: 'SO-104', label: 'Fridge', delivered: false }, can: { ...noActions, cancel: true } });

beforeEach(() => {
  sessionStorage.clear();
  view = mount();
  answer = depositPage([row], { pagination: { page: 1, pageSize: 25, total: 60, totalPages: 3 } });
  api.get.mockImplementation(async (url: string) => ({ data: { data: url === '/treasury/deposits' ? answer : [] } }));
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); });

const open = async (scope = branchScope('b1')) => {
  await view.render(<MemoryRouter><DepositsPage /></MemoryRouter>, scope);
  await settle(20);
};
const listCalls = () => api.get.mock.calls.filter(([url]) => url === '/treasury/deposits').map(([, config]) => config.params);
const lastList = () => listCalls().at(-1);

it('opens on held deposits, with totals from the server', async () => {
  await open();
  expect(lastList()).toEqual({ status: 'HELD', page: 1, pageSize: 25, search: undefined });
  expect(Array.from(view.host.querySelectorAll('[aria-label="Deposit totals"] dd')).map((item) => item.textContent)).toEqual(['$300.00895,000 LBP', '3']);
  expect(view.host.textContent).toContain('Total held is money that could still be refunded, including deposits on invoices not delivered yet.');
});

it('goes back to page 1 when the filter or search changes', async () => {
  await open();
  await click('Page 2');
  await waitFor(() => expect(lastList()).toMatchObject({ page: 2 }));
  await click('Used / المستعملة');
  await waitFor(() => expect(lastList()).toMatchObject({ status: 'USED', page: 1 }));
  await type(view.host.querySelector('input[type="search"]'), 'rami');
  await waitFor(() => expect(lastList()).toMatchObject({ status: 'USED', page: 1, search: 'rami' }));
});

it('does not offer Add deposit until one branch is chosen', async () => {
  await open(branchScope('all'));
  const button = findButton('Add deposit') as HTMLButtonElement;
  expect([button.disabled, button.title]).toEqual([true, CREATE_NEEDS_BRANCH]);
});

it('opens a row action for the branch of that row, under All branches', async () => {
  await open(branchScope('all'));
  expect(view.host.querySelector('tbody')!.textContent).toContain('فرع صور');
  await click('Actions for the deposit of Rami Haddad', view.host.querySelector('table')!);
  await click('Cancel and refund');
  await settle(10);
  expect(dialog('Cancel and refund / إلغاء ورد المبلغ')!.textContent).toContain('فرع صور');
  expect(getRecordBranch()).toBe('b2');
});

it('keeps the rows and offers Retry when a refresh fails', async () => {
  await open();
  api.get.mockRejectedValue(new Error('Network Error'));
  await act(async () => { await view.client.refetchQueries(); });
  await settle(20);
  expect(view.host.textContent).toContain('SO-104');
  expect(findButton('Retry / أعد المحاولة')).toBeDefined();
});

it('says why the list is empty', async () => {
  answer = depositPage([]);
  await open();
  expect(view.host.textContent).toContain('No deposits held');
  await type(view.host.querySelector('input[type="search"]'), 'zzz');
  await waitFor(() => expect(view.host.textContent).toContain('No deposit matches'));
});
