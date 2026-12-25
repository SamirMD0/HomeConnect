// @vitest-environment jsdom
import { AxiosError } from 'axios';
import { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { branchScope, click, findButton, mount, press, settle, type, waitFor } from '../../features/customers/test-dom';
import { getRecordBranch } from '../../features/branches/scope/branch-scope-store';
import { DamagedReturnRecoveryPanel } from '../../features/sales-orders/components/DamagedReturnRecoveryPanel';
import { OrderReturns } from '../../features/sales-orders/components/OrderReturns';
import { SalesReturnDialog } from '../../features/sales-orders/components/SalesReturnDialog';
import type { ReviewedSalesReturn, SalesOrder, SalesReturn, SalesReturnRequest } from '../../features/sales-orders/types/sales-orders.types';
import { ReturnApprovalsPage } from './ReturnApprovalsPage';
import { SalesReturnPage } from './SalesReturnPage';

const { apiMock, auth, toastMock } = vi.hoisted(() => ({
  apiMock: { get: vi.fn(), post: vi.fn() },
  auth: { role: 'ADMIN' },
  toastMock: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('../../services/api', () => ({ api: apiMock }));
vi.mock('react-hot-toast', () => ({ default: toastMock }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: auth.role } }) }));

const request = (over: Partial<SalesReturnRequest> & { branchId?: string } = {}): SalesReturnRequest => ({
  id: 'r1', salesOrderId: 'o1', orderNumber: 'SO-1', customer: { id: 'c1', name: 'Rami', phone: '1' }, status: 'PENDING',
  lines: [{ productName: 'Fridge', quantity: 2, stockDisposition: 'DAMAGED', conditionNote: null }], refundMethod: 'NONE',
  approvalReasons: ['EMPLOYEE'], reason: 'Door is bent', currency: 'USD', totalIncVat: '300.00', baseTotalIncVat: '300.00',
  requestedByName: 'Ali', requestedByRole: 'EMPLOYEE', requestedAt: '2026-12-02T22:30:00.000Z', decidedByName: null, decidedAt: null, decisionReason: null, salesReturn: null,
  branchId: 'b2', ...over,
} as SalesReturnRequest);
const reviewed = (over: Partial<ReviewedSalesReturn> = {}): ReviewedSalesReturn => ({
  id: 's1', returnNumber: 'SO-1-R1', salesOrder: { id: 'o1', orderNumber: 'SO-1' }, customer: { id: 'c1', name: 'Rami' }, returnDate: '2026-12-02',
  processedAt: '2026-12-02T08:00:00.000Z', processedByName: 'Nour', reason: 'Changed mind', currency: 'USD', refundMethod: 'NONE', totalIncVat: '50.00',
  baseTotalIncVat: '50.00', receivableReliefAmount: '50.00', refundableAmount: '0.00', items: [{ productNameSnapshot: 'Fan', quantity: 1, stockDisposition: 'SELLABLE' }],
  reviewStatus: 'PENDING_REVIEW', reviewedByName: null, reviewedAt: null, reversal: null, ...over,
});
const line = { id: 'i1', productId: 'p1', salesOrderStockFulfillmentId: 'f1', productNameSnapshot: 'Fridge', productModelSnapshot: null, skuSnapshot: null, quantity: 1,
  unitPriceSnapshot: '100.00', discountAmount: '0.00', subtotalExVat: '90.09', vatAmount: '9.91', totalIncVat: '100.00', taxRateSnapshot: '11', taxCodeSnapshot: null,
  stockDisposition: 'DAMAGED' as const, conditionNote: 'Door dent' };
const posted: SalesReturn = {
  id: 's1', returnNumber: 'SO-1-R1', salesOrderId: 'o1', branchId: 'b1', customerId: 'c1', salesOrder: { id: 'o1', orderNumber: 'SO-1', orderDate: '2026-09-01' },
  customer: { id: 'c1', name: 'Rami', phone: '1', address: null }, returnDate: '2026-09-10', processedAt: '2026-09-10T10:00:00.000Z', reason: 'Bent door',
  currency: 'USD', exchangeRate: '1.000000', subtotalExVat: '90.09', vatAmount: '9.91', totalIncVat: '100.00', receivableReliefAmount: '60.00', refundableAmount: '40.00',
  refundMethod: 'CASH_OUT', deliveryReturned: false, deliveryTaxTreatment: null, deliveryTaxRateSnapshot: null, deliveryFeeExVat: null, deliveryVatAmount: null,
  deliveryFeeIncVat: null, processedByName: 'Nour', processedByUsername: 'nour', documentRoute: '/sales-returns/s1', items: [line],
  cashRefund: { id: 'x', amount: '40.00' }, customerCredit: null,
};
const business = { id: 'primary', shopName: 'Home Connect', address: 'Beirut', phone: '01', taxNumber: 'V', logoUrl: null, email: null, returnWindowDays: 14 };

const data = { requests: [request()], review: [reviewed()], posted: posted as SalesReturn, counts: undefined as unknown, fail: {} as Record<string, number> };
const httpError = (status: number, message = 'Server says no') => new AxiosError('failed', 'ERR', undefined, {}, { status, data: { error: { message } } } as never);
const lost = () => new AxiosError('Network Error', 'ERR_NETWORK');
const ok = (value: unknown) => Promise.resolve({ data: { data: value } });

function get(url: string) {
  if (data.fail[url]) return Promise.reject(httpError(data.fail[url]!));
  if (url === '/sales-returns/requests') return ok(data.requests);
  if (url === '/sales-returns/review') return ok(data.review);
  if (url === '/sales-returns/counts') return ok(data.counts ?? { pendingRequests: 0, awaitingReview: 0, total: 0 });
  if (url === '/sales-returns/s1') return ok(data.posted);
  if (url === '/treasury/destinations') return ok([{ id: 'box1', branchId: 'b2', kind: 'BRANCH_CASH', name: 'Tyre drawer' }]);
  if (url.includes('business')) return ok(business);
  return ok([]);
}

let screen: ReturnType<typeof mount>;
const originalZone = process.env.TZ;
beforeAll(() => { process.env.TZ = 'UTC'; });
afterAll(() => { process.env.TZ = originalZone; });
beforeEach(() => {
  auth.role = 'ADMIN';
  Object.assign(data, { requests: [request()], review: [reviewed()], posted, counts: undefined, fail: {} });
  apiMock.get.mockReset().mockImplementation(get);
  apiMock.post.mockReset().mockImplementation(() => ok({}));
  toastMock.success.mockReset();
  toastMock.error.mockReset();
  screen = mount();
});
afterEach(() => {
  screen.unmount();
  sessionStorage.clear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const text = () => document.body.textContent ?? '';
const app = (path: string) => (
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/sales-returns" element={<ReturnApprovalsPage />} />
      <Route path="/sales-returns/:returnId" element={<SalesReturnPage />} />
    </Routes>
  </MemoryRouter>
);
const openList = async (kind: 'all' | 'b1' = 'b1') => {
  await screen.render(app('/sales-returns'), branchScope(kind));
  await waitFor(() => expect(text()).toContain('SO-1'));
};
const openDetail = async () => {
  await screen.render(app('/sales-returns/s1'));
  await waitFor(() => expect(text()).toContain('SO-1-R1'));
};
/** Approve and Reject live in the row's menu, or as buttons on the row. */
const rowAction = async (label: RegExp) => {
  const find = () => Array.from(document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')).find((element) => label.test(element.textContent?.trim() ?? ''));
  if (!find()) {
    const trigger = document.querySelector<HTMLElement>('button[aria-haspopup="menu"]');
    await act(async () => trigger!.click());
    await settle(10);
  }
  expect(find(), String(label)).toBeDefined();
  await act(async () => find()!.click());
};
const box = () => document.querySelector<HTMLElement>('[role="dialog"]');
const buttonIn = (label: RegExp) => Array.from(box()!.querySelectorAll('button')).find((element) => label.test(element.textContent ?? ''))!;
const doubleClick = async (element: HTMLElement) => act(async () => { element.click(); element.click(); });
const postsTo = (url: string) => apiMock.post.mock.calls.filter(([called]) => called === url);

describe('returns list', () => {
  it('keeps approval status, sale and refund amount after a reload, without posting anything', async () => {
    data.requests = [request({ status: 'APPROVED', decidedByName: 'Samir', decidedAt: '2026-12-03T08:00:00.000Z', decisionReason: 'Checked it', salesReturn: { id: 's1', returnNumber: 'SO-1-R1' } })];
    for (let visit = 0; visit < 2; visit += 1) {
      await openList();
      for (const shown of ['SO-1', '$300.00', 'Approved', 'Samir', 'Checked it', 'SO-1-R1']) expect(text()).toContain(shown);
      expect(document.querySelector('a[href="/sales-orders/o1"]')).not.toBeNull();
      expect(document.querySelector('a[href="/sales-returns/s1"]')).not.toBeNull();
      screen.unmount();
      screen = mount();
    }
    expect(apiMock.post).not.toHaveBeenCalled();
  });

  it('shows staff only their requests: no posted tab, no decisions, no review request', async () => {
    auth.role = 'EMPLOYEE';
    await openList();
    expect(findButton('Posted by an accountant / سجّلها محاسب')).toBeUndefined();
    expect(apiMock.get.mock.calls.map(([url]) => url)).not.toContain('/sales-returns/review');
    const menu = document.querySelector<HTMLElement>('button[aria-haspopup="menu"]');
    if (menu) await act(async () => menu.click());
    expect(text()).not.toMatch(/Approve|Reject|Reverse|Mark reviewed/);
  });

  it('puts requests and posted returns in separate tabs, and remembers the tab', async () => {
    await openList();
    expect(text()).not.toContain('Nour');
    await click('Posted by an accountant / سجّلها محاسب');
    expect(text()).toContain('Nour');
    expect(text()).toContain('$50.00');
    screen.unmount();
    screen = mount();
    await screen.render(app('/sales-returns'));
    await waitFor(() => expect(text()).toContain('Nour'));
  });

  it('dates a request by the shop day, not the computer', async () => {
    await openList();
    expect(text()).toContain('03/12/2026');
  });

  it('keeps the rows on screen when a refresh fails', async () => {
    await openList();
    data.fail['/sales-returns/requests'] = 500;
    await act(async () => { await screen.client.refetchQueries({ queryKey: ['sales-returns'] }); });
    await settle(10);
    expect(text()).toContain('SO-1');
    expect(text()).toContain('Could not refresh');
  });

  it('asks before Escape throws away a typed rejection, then rejects once with the record branch', async () => {
    let branch: string | null = null;
    apiMock.post.mockImplementation(() => { branch = getRecordBranch(); return ok({}); });
    await openList('all');
    await rowAction(/^Reject/);
    await type(box()!.querySelector('textarea'), 'Item was used');
    await press('Escape');
    await settle(50);
    expect(text()).toContain('Discard what you entered?');
    await click('Cancel', document.querySelector('[role="alertdialog"]')!);
    expect(box()!.querySelector('textarea')!.value).toBe('Item was used');
    await doubleClick(buttonIn(/^Reject/));
    await settle(30);
    expect(postsTo('/sales-returns/requests/r1/reject')).toEqual([['/sales-returns/requests/r1/reject', { reason: 'Item was used' }]]);
    expect(branch).toBe('b2');
  });

  it('names the warehouse a request asks for, in the list and before approving, and says when it is off', async () => {
    const back = (isActive: boolean) => request({ lines: [{ productName: 'Fridge', quantity: 2, stockDisposition: 'SELLABLE', conditionNote: null, warehouse: { name: 'Store A', isActive } }] });
    data.requests = [back(true)];
    await openList('all');
    expect(text()).toContain('2 × Fridge → Store A');
    expect(text()).not.toContain('switched off');
    data.requests = [back(false)];
    await act(async () => findButton('Refresh')!.click());
    await waitFor(() => expect(text()).toContain('switched off: goes to the shop floor'));
    await rowAction(/^Approve/);
    expect(box()!.textContent).toContain('→ Store A (switched off');
  });

  it("shows the record branch's cash box under All branches, also when the dialog is reopened", async () => {
    data.requests = [request({ refundMethod: 'CASH_OUT' })];
    await openList('all');
    for (let visit = 0; visit < 2; visit += 1) {
      await rowAction(/^Approve/);
      await waitFor(() => expect(box()!.textContent).toContain('Tyre drawer'));
      await act(async () => buttonIn(/^Close$/).click());
      await waitFor(() => expect(box()).toBeNull());
    }
  });

  it('approves once with the same body, and stays open while saving', async () => {
    let finish: () => void = () => undefined;
    apiMock.post.mockImplementation(() => new Promise((resolve) => { finish = () => resolve({ data: { data: {} } }); }));
    await openList();
    await rowAction(/^Approve/);
    await doubleClick(buttonIn(/^Approve/));
    await press('Escape');
    await settle(50);
    expect(box()).not.toBeNull();
    expect(postsTo('/sales-returns/requests/r1/approve')).toEqual([['/sales-returns/requests/r1/approve', {}]]);
    await act(async () => finish());
    await waitFor(() => expect(box()).toBeNull());
  });

  it('never calls a lost connection a failure, and shows what the server said otherwise', async () => {
    apiMock.post.mockRejectedValueOnce(lost()).mockRejectedValueOnce(httpError(409, 'This return request was already decided'));
    await openList();
    await rowAction(/^Approve/);
    await act(async () => buttonIn(/^Approve/).click());
    await waitFor(() => expect(text()).toContain('this may have been saved'));
    await act(async () => buttonIn(/^Approve/).click());
    await waitFor(() => expect(text()).toContain('This return request was already decided'));
  });

  it('marks a return reviewed once on a double click', async () => {
    await openList();
    await click('Posted by an accountant / سجّلها محاسب');
    const menu = document.querySelector<HTMLElement>('button[aria-haspopup="menu"]');
    if (menu) { await act(async () => menu.click()); await settle(10); }
    const mark = Array.from(document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')).find((element) => /^Mark reviewed/.test(element.textContent?.trim() ?? ''))!;
    await doubleClick(mark);
    await settle(30);
    expect(postsTo('/sales-returns/s1/review')).toHaveLength(1);
  });
});

describe('what waits for the admin', () => {
  const tabs = () => Array.from(document.querySelectorAll('[role="tab"]')).map((element) => `${element.getAttribute('aria-selected')} ${element.textContent}`);
  const markRow = async (index: number) => {
    await act(async () => document.querySelectorAll<HTMLElement>('button[aria-haspopup="menu"]')[index]!.click());
    await settle(10);
    await act(async () => Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((element) => /^Mark reviewed/.test(element.textContent ?? ''))!.click());
    await settle(20);
  };

  it('opens the tab that has work, counts it, and stays there once the work is done', async () => {
    data.requests = [];
    data.counts = { pendingRequests: 0, awaitingReview: 1, total: 1 };
    await screen.render(app('/sales-returns'), branchScope('b1'));
    await waitFor(() => expect(text()).toContain('SO-1-R1'));
    expect(tabs()).toEqual(['false Return requests / طلبات الإرجاع', 'true Posted by an accountant / سجّلها محاسب (1)']);
    data.review = [];
    data.counts = { pendingRequests: 1, awaitingReview: 0, total: 1 };
    await markRow(0);
    await waitFor(() => expect(tabs()).toEqual(['false Return requests / طلبات الإرجاع (1)', 'true Posted by an accountant / سجّلها محاسب']));
  });

  it('keeps the tab the admin picked, whatever waits in the other one', async () => {
    data.counts = { pendingRequests: 0, awaitingReview: 1, total: 1 };
    await screen.render(app('/sales-returns'), branchScope('b1'));
    await waitFor(() => expect(tabs()[1]).toMatch(/^true/));
    await act(async () => document.querySelectorAll<HTMLElement>('[role="tab"]')[0]!.click());
    screen.unmount();
    screen = mount();
    await screen.render(app('/sales-returns'), branchScope('b1'));
    await waitFor(() => expect(tabs()[1]).toContain('(1)'));
    expect(tabs()[0]).toMatch(/^true/);
  });

  it('marks a second return while the list is still refreshing from the first', async () => {
    data.review = [reviewed(), reviewed({ id: 's9', returnNumber: 'SO-9-R1' })];
    await openList();
    await click('Posted by an accountant / سجّلها محاسب');
    apiMock.get.mockImplementation(() => new Promise(() => undefined));
    await markRow(0);
    await markRow(1);
    expect(postsTo('/sales-returns/s1/review')).toHaveLength(1);
    expect(postsTo('/sales-returns/s9/review')).toHaveLength(1);
  });

  it('does not say "waiting" when every request is asked for', async () => {
    data.requests = [];
    await screen.render(app('/sales-returns'), branchScope('b1'));
    await waitFor(() => expect(text()).toContain('Nothing is waiting for approval.'));
    await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await waitFor(() => expect(text()).toContain('Return requests appear here.'));
    expect(text()).not.toContain('Nothing is waiting');
  });

  it('stops a note the server would refuse, and allows none', async () => {
    await openList();
    await rowAction(/^Approve/);
    const note = Array.from(box()!.querySelectorAll<HTMLInputElement>('input')).pop()!;
    await type(note, 'ok');
    expect((buttonIn(/^Approve/) as HTMLButtonElement).disabled).toBe(true);
    expect(box()!.textContent).toContain('Write at least 5 letters');
    await type(note, '');
    expect((buttonIn(/^Approve/) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('return document page', () => {
  it('shows a reversal with plain quantities', async () => {
    data.posted = { ...posted, returnNumber: 'SO-1-R1-REV', items: [{ ...line, quantity: -1 }], cashRefund: null, reversesReturn: { id: 's0', returnNumber: 'SO-1-R1' } } as SalesReturn;
    await openDetail();
    const items = document.querySelector('[aria-label="Items reversed"]')!;
    expect(items.textContent).toContain('× 1');
    expect(items.textContent).not.toContain('-1');
  });

  it('splits the refund into debt, cash and store credit, and shows the item condition', async () => {
    await openDetail();
    const split = document.querySelector('[aria-label="Refund breakdown"]')!;
    expect(split.textContent).toContain('$60.00');
    expect(split.textContent).toContain('$40.00');
    expect(split.textContent).toContain('$0.00');
    expect(text()).toContain('Door dent');
    expect(apiMock.post).not.toHaveBeenCalled();
  });

  it('asks before throwing away a half-filled reversal, then reverses once', async () => {
    await openDetail();
    await click('Reverse / عكس');
    await act(async () => (box()!.querySelector('input[type="radio"]') as HTMLInputElement).click());
    await type(box()!.querySelector('textarea'), 'Wrong item');
    await press('Escape');
    await settle(50);
    expect(text()).toContain('Discard what you entered?');
    await click('Cancel', document.querySelector('[role="alertdialog"]')!);
    await doubleClick(buttonIn(/^Reverse/));
    await settle(30);
    expect(postsTo('/sales-returns/s1/reverse')).toEqual([['/sales-returns/s1/reverse', { reason: 'Wrong item', cashRefundRecovered: true }]]);
  });

  it('keeps the document when a refresh fails, and drops it when the record is gone', async () => {
    await openDetail();
    data.fail['/sales-returns/s1'] = 500;
    await act(async () => { await screen.client.refetchQueries({ queryKey: ['sales-returns'] }); });
    await settle(10);
    expect(text()).toContain('SO-1-R1');
    expect(text()).toContain('Could not refresh');
    data.fail['/sales-returns/s1'] = 404;
    await act(async () => { await screen.client.refetchQueries({ queryKey: ['sales-returns'] }); });
    await settle(10);
    expect(document.querySelector('.document-page')).toBeNull();
  });
});

describe('return to stock', () => {
  it('asks before losing the reason, saves once, and does not call a lost answer a failure', async () => {
    apiMock.post.mockRejectedValue(lost());
    await screen.render(<DamagedReturnRecoveryPanel salesReturn={posted} />);
    await click('Return to stock / إعادة إلى المخزون');
    await type(box()!.querySelector('textarea'), 'Repaired');
    await press('Escape');
    await settle(50);
    expect(text()).toContain('Discard what you entered?');
    await click('Cancel', document.querySelector('[role="alertdialog"]')!);
    await doubleClick(buttonIn(/^Return to stock/));
    await waitFor(() => expect(text()).toContain('this may have been saved'));
    expect(postsTo('/sales-returns/s1/items/i1/return-to-stock')).toEqual([['/sales-returns/s1/items/i1/return-to-stock', { reason: 'Repaired' }]]);
  });
});

const item = (id: string, name: string) => ({ id, productNameSnapshot: name, quantity: 2, product: null, stockFulfillments: [], remainingReturnableQuantity: 2 });
const order = (items = [item('l1', 'Fan')]) => ({
  id: 'o1', orderNumber: 'SO-1', branchId: 'b1', customer: { name: 'Rami' }, currency: 'LBP', orderDate: '2099-01-01', deliveredAt: null, deliveryFee: '0', items, returns: [],
}) as unknown as SalesOrder;
const dialogFor = (value: SalesOrder, onClose = () => undefined) => <MemoryRouter><SalesReturnDialog order={value} onClose={onClose} /></MemoryRouter>;
const fill = async () => {
  await type(box()!.querySelector('input[type="number"]'), '1');
  const areas = box()!.querySelectorAll('textarea');
  await type(areas[areas.length - 1]!, 'Changed mind');
};
const submit = () => buttonIn(/Post return/);

describe('starting a return from the order', () => {
  it('keeps what was typed until the user agrees to discard it', async () => {
    const onClose = vi.fn();
    await screen.render(dialogFor(order(), onClose));
    await fill();
    await press('Escape');
    await settle(50);
    expect(onClose).not.toHaveBeenCalled();
    expect(text()).toContain('Discard what you entered?');
  });

  it('sends the same body once, keeps its key on retry, and never calls a lost answer a failure', async () => {
    apiMock.post.mockRejectedValue(lost());
    await screen.render(dialogFor(order()));
    await fill();
    await doubleClick(submit());
    await waitFor(() => expect(text()).toContain('this may have been saved'));
    await act(async () => submit().click());
    await settle(30);
    const calls = postsTo('/sales-orders/o1/return');
    expect(calls).toHaveLength(2);
    expect(calls[0]![1]).toEqual({
      idempotencyKey: expect.stringMatching(/^sales-return-/), items: [{ salesOrderItemId: 'l1', quantity: 1, stockDisposition: 'SELLABLE', conditionNote: null }],
      returnDeliveryFee: false, refundMethod: 'NONE', reason: 'Changed mind', overrideReturnWindow: false, windowOverrideReason: null,
    });
    expect(calls[1]![1]).toEqual(calls[0]![1]);
  });

  it('survives the order gaining a line while it is open, and offers no delivery refund without a fee', async () => {
    await screen.render(dialogFor(order()));
    await screen.render(dialogFor(order([item('l1', 'Fan'), item('l2', 'Heater')])));
    expect(text()).toContain('Heater');
    expect(box()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!.disabled).toBe(true);
  });
});

describe('the order page', () => {
  it('lists the linked returns with their refunds, and nothing when there are none', async () => {
    const returns = [
      { id: 's1', returnNumber: 'SO-1-R1', returnDate: '2026-09-10', totalIncVat: '895000', refundMethod: 'CASH_OUT', deliveryReturned: false, reversesReturnId: null, reversal: { id: 's2', returnNumber: 'SO-1-R1-REV' }, documentRoute: '' },
    ];
    await screen.render(<MemoryRouter><OrderReturns order={{ ...order(), returns } as SalesOrder} /></MemoryRouter>);
    for (const shown of ['SO-1-R1', '10/09/2026', '895,000 LBP', 'Reversed']) expect(text()).toContain(shown);
    expect(document.querySelector('a[href="/sales-returns/s1"]')).not.toBeNull();
    await screen.render(<MemoryRouter><OrderReturns order={order()} /></MemoryRouter>);
    expect(text()).toBe('');
  });
});
