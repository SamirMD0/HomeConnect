// @vitest-environment jsdom
import { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, toast, bridge } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn() }, bridge: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('../../services/api', () => ({ api }));
vi.mock('react-hot-toast', () => ({ default: toast }));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', role: 'EMPLOYEE' } }) }));

import { findButton, mount, type, waitFor } from '../../features/customers/test-dom';
import { ProductLabelPage } from './ProductLabelPage';
import { ProductLabelsPage } from './ProductLabelsPage';

const payload = { id: 'p1', name: 'Washer', model: 'W1', brand: null, sku: 'HC-1', barcodeValue: 'HC-1', barcodeSource: 'SKU', internalPriceCode: null };
const refused = (status: number, message: string) => Object.assign(new Error(message), { response: { status, data: { error: { message } } } });
let product: Record<string, unknown>;
let single: () => Promise<unknown>;
let batch: () => Promise<unknown>;
let view: ReturnType<typeof mount>;
const show = (url: string) => view.render(
  <MemoryRouter initialEntries={[url]}><Routes>
    <Route path="/products/labels" element={<ProductLabelsPage />} />
    <Route path="/products/:id/label" element={<ProductLabelPage />} />
  </Routes></MemoryRouter>,
);
const text = () => document.body.textContent ?? '';
const labels = () => document.querySelectorAll('.product-label').length;
const field = (name: string) => Array.from(document.querySelectorAll('label')).find((node) => node.textContent?.startsWith(name))!.querySelector('input');
const printButton = () => findButton('Print') as HTMLButtonElement;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  window.electronAPI = { printLabels: bridge } as unknown as typeof window.electronAPI;
  bridge.mockResolvedValue({ printed: true });
  product = { id: 'p1', isActive: true };
  single = () => Promise.resolve({ data: { data: { payload, warnings: [] } } });
  batch = () => Promise.resolve({ data: { data: { labels: [payload], warnings: [] } } });
  api.get.mockImplementation((url: string) => url === '/products/p1/label' ? single()
    : url === '/products/labels' ? batch()
      : url === '/products/p1' ? Promise.resolve({ data: { data: product } })
        : Promise.resolve({ data: { data: { settings: null, allowedPricingPresets: [], encodingPresets: [] } } }));
  view = mount();
});
afterEach(() => view.unmount());

describe('one product label', () => {
  it('previews the copies kept in the address, in English, and prints once on a double click', async () => {
    let done!: (value: unknown) => void;
    bridge.mockReturnValue(new Promise((resolve) => { done = resolve; }));
    localStorage.setItem('homeconnect.product-label-dimensions', JSON.stringify({ widthMm: 58, heightMm: 40, autoFit: false }));
    await show('/products/p1/label?copies=3');
    expect(text()).toContain('Loading label');
    await waitFor(() => expect(labels()).toBe(3));
    expect(/[؀-ۿ]/.test(text())).toBe(false);
    await act(async () => { printButton().click(); printButton().click(); });
    expect(bridge).toHaveBeenCalledTimes(1);
    expect(bridge).toHaveBeenCalledWith({ widthMm: 58, heightMm: 40, autoFit: false });
    await act(async () => done({ printed: true }));
  });
  it('says a wrong number of copies or size beside the field and will not print it', async () => {
    localStorage.setItem('homeconnect.product-label-dimensions', JSON.stringify({ widthMm: 58, heightMm: 40, autoFit: false }));
    await show('/products/p1/label');
    await waitFor(() => expect(labels()).toBe(1));
    await type(field('Copies'), '41');
    expect(text()).toContain('Enter a whole number from 1 to 40');
    expect(printButton().disabled).toBe(true);
    await type(field('Copies'), '2');
    expect(labels()).toBe(2);
    await type(field('Width mm'), '5');
    expect(text()).toContain('Enter 20 to 210');
    expect(printButton().disabled).toBe(true);
  });
  it('says the product is gone, or offers Retry when the server cannot answer', async () => {
    single = () => Promise.reject(refused(404, 'Product not found'));
    await show('/products/p1/label');
    await waitFor(() => expect(text()).toContain('This product no longer exists'));
    expect(printButton().disabled).toBe(true);
    view.unmount();
    view = mount();
    single = () => Promise.reject(refused(400, 'Bad request'));
    await show('/products/p1/label');
    await waitFor(() => expect(findButton('Retry')).toBeDefined());
  });
  it('says an archived product is archived, and a printer failure in plain words', async () => {
    product = { id: 'p1', isActive: false };
    bridge.mockResolvedValue({ printed: false, error: 'ERR_PRINT_0x5' });
    localStorage.setItem('homeconnect.product-label-dimensions', JSON.stringify({ widthMm: 58, heightMm: 40, autoFit: false }));
    await show('/products/p1/label');
    await waitFor(() => expect(text()).toContain('This product is archived.'));
    await waitFor(() => expect(printButton().disabled).toBe(false));
    await act(async () => printButton().click());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('printer is on and connected')));
  });
});

describe('label sheet', () => {
  it('says when no product is selected, without asking the server for labels', async () => {
    await show('/products/labels');
    expect(text()).toContain('No products are selected.');
    expect(api.get).not.toHaveBeenCalledWith('/products/labels', expect.anything());
  });
  it('goes to Products from an empty page, wherever it was opened from', async () => {
    await view.render(<MemoryRouter initialEntries={['/scanner', '/products/labels']}><Routes>
      <Route path="/products/labels" element={<ProductLabelsPage />} /><Route path="/products" element={<p>the product list</p>} /><Route path="*" element={<p>elsewhere</p>} />
    </Routes></MemoryRouter>);
    await act(async () => findButton('Go to Products')!.click());
    expect(text()).toContain('the product list');
  });
  it('gives up text for the barcode, and will not print a label that still cannot hold it', async () => {
    // The barcode ends at 60mm in the usual look, and at `least` once the text is as small as it gets.
    let least = 25;
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const density = this.closest<HTMLElement>('.product-label')?.dataset.density;
      return { top: 0, bottom: (density === 'minimal' ? least : 60) * (96 / 25.4), height: 0 } as DOMRect;
    });
    await show('/products/labels?ids=p1');
    await waitFor(() => expect(printButton().disabled).toBe(false));
    expect(document.querySelector<HTMLElement>('.product-label')!.dataset.density).toBe('minimal');
    view.unmount();
    view = mount();
    least = 40;
    await show('/products/labels?ids=p1');
    await waitFor(() => expect(text()).toContain('The barcode does not fit on this label.'));
    expect(printButton().disabled).toBe(true);
    rect.mockRestore();
  });
  it('counts the products in a warning and folds their names away', async () => {
    batch = () => Promise.resolve({ data: { data: { labels: [payload], warnings: [
      { productId: 'a', code: 'FALLBACK_TO_SKU', name: 'Fan' }, { productId: 'b', code: 'FALLBACK_TO_SKU', name: 'Oven' }, { productId: 'c', code: 'SECRET_NO_COST', name: 'Fridge / big' }] } } });
    await show('/products/labels?ids=p1');
    await waitFor(() => expect(text()).toContain('No barcode saved for 2 products — the SKU will print instead.'));
    expect(text()).toContain('No cost is recorded for Fridge / big — staff code left blank.');
    expect(document.querySelector('details')!.open).toBe(false);
    expect(document.querySelector('details')!.textContent).toContain('Oven');
  });
  it('shows a failed read with Retry, not as nothing to print', async () => {
    batch = () => Promise.reject(refused(400, 'Too many products'));
    await show('/products/labels?ids=p1');
    await waitFor(() => expect(text()).toContain('Too many products'));
    expect(findButton('Retry')).toBeDefined();
    expect(text()).not.toContain('No printable labels');
    expect(printButton().disabled).toBe(true);
  });
  it('leaves a phone request for the person to confirm when a product was left out', async () => {
    batch = () => Promise.resolve({ data: { data: { labels: [payload], warnings: [{ productId: 'p2', code: 'ARCHIVED_EXCLUDED', name: 'Old fan' }] } } });
    api.get.mockImplementation((url: string) => url === '/products/labels' ? batch()
      : url === '/print-jobs/j1' ? Promise.resolve({ data: { data: { id: 'j1', status: 'WAITING', copies: 2, requestedBy: { fullName: 'Rami' }, items: [{}, {}] } } })
        : Promise.resolve({ data: { data: { settings: null, allowedPricingPresets: [], encodingPresets: [] } } }));
    localStorage.setItem('homeconnect.product-label-sheet', JSON.stringify({ mode: 'STICKER', labelWidthMm: 58, labelHeightMm: 40 }));
    await show('/products/labels?ids=p1,p2&copies=2&printJob=j1');
    await waitFor(() => expect(findButton('Mark as printed')).toBeDefined());
    expect(labels()).toBe(2);
    expect(bridge).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Old fan');
    expect(api.post).not.toHaveBeenCalled();
  });
});
