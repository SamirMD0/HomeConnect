// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, toast } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn() }, toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../services/api', () => ({ api }));
vi.mock('react-hot-toast', () => ({ default: toast }));

import { click, dialog, findButton, mount, waitFor } from '../customers/test-dom';
import { PhonePrintRequestsInbox } from './PhonePrintRequestsInbox';
import { PrintRequestDetail } from './PrintRequestDetail';
import { copiesFromParams, usePrintJobRun, type PrintResult } from './usePrintJobRun';
import { printJobUrl, type PrintJob } from './print-jobs.api';
import { reprintUrl } from './print-job-parts';

const job = (over: Partial<PrintJob> = {}): PrintJob => ({
  id: 'job-1', kind: 'PRICING_CARD', status: 'WAITING', branch: { id: 'b', name: 'Main' }, copies: 2, note: null, template: null,
  requestedBy: { id: 'u', fullName: 'Rami' }, createdAt: '2027-03-01T10:00:00Z', printedAt: null, printedBy: null, dismissedAt: null, dismissedBy: null, dismissReason: null,
  items: [{ productId: 'p-1', name: 'Washer', model: null, sku: 'HC-1', barcode: null }, { productId: 'p-2', name: 'Dryer', model: null, sku: 'HC-2', barcode: null }, { productId: 'p-3', name: 'Fridge', model: null, sku: 'HC-3', barcode: null }],
  ...over,
} as PrintJob);
const page = (items: PrintJob[], total = items.length) => ({ data: { data: items, meta: { pagination: { totalItems: total } } } });
const refused = (status: number, message: string) => Object.assign(new Error(message), { response: { status, data: { error: { message } } } });

let view: ReturnType<typeof mount>;
let address = '';
const Where = () => { const location = useLocation(); useEffect(() => { address = location.pathname + location.search; }); return null; };
const show = (url: string, extra?: React.ReactNode) => view.render(
  <MemoryRouter initialEntries={[url]}><Where /><Routes>
    <Route path="/print-requests" element={<PhonePrintRequestsInbox />} />
    <Route path="/print-requests/:jobId" element={<PrintRequestDetail />} />
    <Route path="*" element={extra ?? null} />
  </Routes></MemoryRouter>,
);
const text = () => document.body.textContent ?? '';
beforeEach(() => { vi.resetAllMocks(); view = mount(); });
afterEach(() => view.unmount());

describe('Phone print requests list', () => {
  it('shows loading, then who asked, how many and Print, with 25 rows never one request per row', async () => {
    let answer!: (value: unknown) => void;
    api.get.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await show('/print-requests');
    expect(text()).toContain('Loading');
    expect(text()).not.toContain('No print requests');
    await act(async () => answer(page([job({ note: 'Window' })])));
    await waitFor(() => expect(text()).toContain('3 products × 2'));
    expect(text()).toContain('Rami');
    expect(text()).toContain('Washer');
    expect(text()).toContain('+2 more');
    expect(text()).not.toContain('Dryer');
    expect(text()).toContain('“Window”');
    expect(findButton('Print / طباعة')).toBeDefined();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/print-jobs', { params: { status: 'WAITING', page: 1, pageSize: 10 } });
  });
  it('says who printed or dismissed a request, in the list', async () => {
    api.get.mockResolvedValue(page([job({ status: 'PRINTED', printedAt: '2027-03-02T10:00:00Z', printedBy: { fullName: 'Hala' } }),
      job({ id: 'job-2', status: 'DISMISSED', dismissedAt: '2027-03-03T10:00:00Z', dismissedBy: { fullName: 'Nour' } })]));
    await show('/print-requests?status=ALL');
    await waitFor(() => expect(text()).toContain('Hala'));
    expect(text()).toContain('2 Mar 2027');
    expect(text()).toContain('Nour');
  });
  it('says when nothing is waiting, and keeps the chosen status in the address', async () => {
    api.get.mockResolvedValue(page([]));
    await show('/print-requests');
    await waitFor(() => expect(text()).toContain('No print requests waiting.'));
    await click('Printed / مطبوع');
    await waitFor(() => expect(address).toBe('/print-requests?status=PRINTED'));
    await waitFor(() => expect(text()).toContain('No printed requests yet.'));
  });
  it('shows a failed read with Retry, never as empty', async () => {
    api.get.mockRejectedValueOnce(refused(403, 'You cannot see this branch')).mockResolvedValue(page([job()]));
    await show('/print-requests');
    await waitFor(() => expect(text()).toContain('You cannot see this branch'));
    expect(text()).not.toContain('No print requests');
    api.get.mockReset();
    view.unmount();
    view = mount();
    api.get.mockRejectedValueOnce(refused(400, 'Bad filter')).mockResolvedValue(page([job()]));
    await show('/print-requests?status=ALL');
    await waitFor(() => expect(findButton('Retry / إعادة المحاولة')).toBeDefined());
    await click('Retry / إعادة المحاولة');
    await waitFor(() => expect(text()).toContain('Washer'));
  });
  it('moves a page past the end back to the last page', async () => {
    api.get.mockImplementation((_url, { params }) => Promise.resolve(params.page > 2 ? page([], 15) : page([job()], 15)));
    await show('/print-requests?page=9');
    await waitFor(() => expect(address).toBe('/print-requests?page=2'));
  });
});

describe('one print request', () => {
  it('says a request that is gone was not found, with a way back', async () => {
    api.get.mockRejectedValue(refused(404, 'Print request not found'));
    await show('/print-requests/job-9');
    await waitFor(() => expect(text()).toContain('was not found in this branch'));
    expect(findButton('Back to print requests / العودة إلى الطلبات')).toBeDefined();
  });
  it('offers a printed request only to open again, without the request', async () => {
    api.get.mockResolvedValue({ data: { data: job({ status: 'PRINTED', printedAt: '2027-03-01T12:00:00Z', printedBy: { fullName: 'Sam' } }) } });
    await show('/print-requests/job-1');
    await waitFor(() => expect(text()).toContain('Sam'));
    expect(findButton('Print / طباعة')).toBeUndefined();
    expect(findButton('Dismiss / رفض')).toBeUndefined();
    expect(reprintUrl(job())).toBe('/products/pricing-cards?ids=p-1%2Cp-2%2Cp-3&copies=2');
  });
  it('dismisses once on a double click and shows the reason the server refused', async () => {
    api.get.mockResolvedValue({ data: { data: job() } });
    api.post.mockRejectedValue(refused(409, 'This request was already printed'));
    await show('/print-requests/job-1');
    await waitFor(() => expect(findButton('Dismiss / رفض')).toBeDefined());
    await click('Dismiss / رفض');
    const box = dialog('Dismiss this request? / رفض هذا الطلب؟')!;
    const confirm = findButton('Dismiss / رفض', box)!;
    await act(async () => { confirm.click(); confirm.click(); });
    await waitFor(() => expect(box.textContent).toContain('This request was already printed'));
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });
  it('says it may have been dismissed when no answer comes back', async () => {
    api.get.mockResolvedValue({ data: { data: job() } });
    api.post.mockRejectedValue(new Error('Network Error'));
    await show('/print-requests/job-1');
    await waitFor(() => expect(findButton('Dismiss / رفض')).toBeDefined());
    await click('Dismiss / رفض');
    await click('Dismiss / رفض', dialog('Dismiss this request? / رفض هذا الطلب؟')!);
    await waitFor(() => expect(text()).toContain('It may have been dismissed'));
  });
});

describe('printing a request through the normal pages', () => {
  const print = vi.fn<() => Promise<PrintResult>>();
  const Runner = ({ direct = true }) => <>{usePrintJobRun({ ready: true, print, direct }).banner}</>;
  const run = (status: PrintJob['status'] = 'WAITING') => {
    api.get.mockResolvedValue({ data: { data: job({ status, printedBy: status === 'PRINTED' ? { fullName: 'Sam' } : null }) } });
    return show('/products/labels?printJob=job-1', <Runner />);
  };
  beforeEach(() => print.mockReset());

  it('prints once and marks it printed', async () => {
    print.mockResolvedValue({ printed: true });
    api.post.mockResolvedValue({ data: { data: job({ status: 'PRINTED' }) } });
    await run();
    await waitFor(() => expect(address).toBe('/print-requests'));
    expect(print).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledTimes(1);
  });
  it('never prints a request someone else already handled', async () => {
    await run('PRINTED');
    await waitFor(() => expect(text()).toContain('مطبوع مسبقًا (Sam)'));
    expect(print).not.toHaveBeenCalled();
  });
  it('keeps the request waiting when the printer is not available, and tries again once', async () => {
    print.mockResolvedValue({ printed: false, error: 'no printer' });
    await run();
    await waitFor(() => expect(text()).toContain('Printing did not finish.'));
    const again = findButton('Try again / أعد المحاولة')!;
    await act(async () => { again.click(); again.click(); });
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
    expect(api.post).not.toHaveBeenCalled();
  });
  it('says so when it printed but no answer came back', async () => {
    print.mockResolvedValue({ printed: true });
    api.post.mockRejectedValue(new Error('Network Error'));
    await run();
    await waitFor(() => expect(text()).toContain('it is never counted twice'));
    expect(findButton('Mark as printed / تم الطباعة')).toBeDefined();
  });
  it('opens the card or label page with the products, copies and request', () => {
    expect(printJobUrl(job({ template: { id: 't-1', name: 'Std' } }))).toBe('/products/pricing-cards?ids=p-1%2Cp-2%2Cp-3&copies=2&printJob=job-1&template=t-1');
    const url = printJobUrl(job({ kind: 'LABEL', template: { id: 't-1', name: 'Std' } }));
    expect(url.startsWith('/products/labels?')).toBe(true);
    expect(url).not.toContain('template');
    expect([copiesFromParams(null), copiesFromParams('0'), copiesFromParams('abc'), copiesFromParams('3'), copiesFromParams('99'), copiesFromParams('2.7')]).toEqual([1, 1, 1, 3, 20, 2]);
  });
});
