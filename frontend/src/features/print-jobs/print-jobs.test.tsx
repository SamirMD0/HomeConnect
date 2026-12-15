import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { PhonePrintRequestsInbox } from './PhonePrintRequestsInbox';
import { copiesFromParams } from './usePrintJobRun';
import { printJobUrl, type PrintJob } from './print-jobs.api';

const state = vi.hoisted(() => ({ jobs: [] as unknown[], error: false, loading: false }));
vi.mock('./usePrintJobs', () => ({
  usePrintJobs: () => ({ data: state.error || state.loading ? undefined : state.jobs, isLoading: state.loading, isError: state.error }),
  usePrintJobActions: () => ({ dismiss: { mutate: vi.fn(), isPending: false }, markPrinted: { mutate: vi.fn(), isPending: false } }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const job = (over: Partial<PrintJob> = {}): PrintJob => ({
  id: 'job-1', kind: 'PRICING_CARD', status: 'WAITING', branch: { id: 'b', name: 'Main' }, copies: 2, note: null, template: null,
  requestedBy: { id: 'u', fullName: 'Rami' }, createdAt: '2027-03-01T10:00:00Z', printedAt: null, printedBy: null, dismissedAt: null, dismissedBy: null, dismissReason: null,
  items: [{ productId: 'p-1', name: 'Washer', model: null, sku: 'HC-1', barcode: null }, { productId: 'p-2', name: 'Dryer', model: null, sku: 'HC-2', barcode: null }, { productId: 'p-3', name: 'Fridge', model: null, sku: 'HC-3', barcode: null }],
  ...over,
} as PrintJob);
const html = () => renderToStaticMarkup(<MemoryRouter><PhonePrintRequestsInbox /></MemoryRouter>);

describe('Phone print requests inbox', () => {
  it('lists a waiting request with who asked, how many, and Print and Dismiss', () => {
    state.error = false; state.loading = false; state.jobs = [job({ note: 'Window' })];
    const out = html();
    expect(out).toContain('3 products × 2');
    expect(out).toContain('Rami');
    expect(out).toContain('Washer · Dryer · Fridge');
    expect(out).toContain('“Window”');
    expect(out).toContain('Print / طباعة');
    expect(out).toContain('Dismiss / رفض');
  });
  it('shows a printed request without actions, and says when nothing is waiting', () => {
    state.jobs = [job({ status: 'PRINTED', printedAt: '2027-03-01T12:00:00Z', printedBy: { fullName: 'Sam' } })];
    const out = html();
    expect(out).toContain('Printed');
    expect(out).toContain('by Sam');
    expect(out).not.toContain('Print / طباعة');
    state.jobs = [];
    expect(html()).toContain('No print requests.');
  });
  it('says so when the requests cannot be loaded', () => {
    state.error = true;
    expect(html()).toContain('Could not load the requests.');
  });
});

describe('printing a request through the normal pages', () => {
  it('opens the card page with the products, copies, template and request', () => {
    expect(printJobUrl(job({ template: { id: 't-1', name: 'Std' } }))).toBe('/products/pricing-cards?ids=p-1%2Cp-2%2Cp-3&copies=2&printJob=job-1&template=t-1');
  });
  it('opens the label page for labels and never carries a template', () => {
    const url = printJobUrl(job({ kind: 'LABEL', template: { id: 't-1', name: 'Std' } }));
    expect(url.startsWith('/products/labels?')).toBe(true);
    expect(url).not.toContain('template');
  });
  it('keeps copies in 1 to 20', () => {
    expect([copiesFromParams(null), copiesFromParams('0'), copiesFromParams('abc'), copiesFromParams('3'), copiesFromParams('99'), copiesFromParams('2.7')]).toEqual([1, 1, 1, 3, 20, 2]);
  });
});
