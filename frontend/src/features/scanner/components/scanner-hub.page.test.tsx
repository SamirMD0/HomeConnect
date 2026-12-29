// @vitest-environment jsdom
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, toast } = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn() }, toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../services/api', () => ({ api }));
vi.mock('react-hot-toast', () => ({ default: toast }));
const signedIn = vi.hoisted(() => ({ id: 'u', role: 'ADMIN' }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => ({ user: signedIn }) }));
vi.mock('../../sales-orders/components/ScannerQuickOrderDialog', () => ({ ScannerQuickOrderDialog: () => null }));
vi.mock('../../products/components/ProductPreviewPanel', () => ({ ProductPreviewPanel: ({ productId }: { productId: string | null }) => <p>preview:{productId ?? 'none'}</p> }));
vi.mock('./PairingQrCode', () => ({ PairingQrCode: () => null }));

import { click, findButton, mount, type, waitFor } from '../../customers/test-dom';
import { ScannerHubPage } from '../../../pages/scanner/ScannerHubPage';

const lan = { mode: 'AVAILABLE', urls: ['http://192.168.0.10:3011/mobile-scanner'], error: null, firewall: null };
const found = (id: string) => ({ data: { data: { status: 'FOUND', normalizedCode: id, matchedBy: 'SKU', alsoMatchedSku: false, product: { id, name: `Product ${id}`, model: 'M', sku: id, isActive: true } } } });
let lanRead: () => Promise<unknown>;
let sessionRead: () => Promise<unknown>;
let scan: (code: string) => Promise<unknown>;
let view: ReturnType<typeof mount>;
const show = () => view.render(<MemoryRouter initialEntries={['/scanner']}><ScannerHubPage /></MemoryRouter>);
const text = () => document.body.textContent ?? '';
const box = () => document.querySelector('input')!;
const submit = async (code: string) => {
  await type(box(), code);
  await act(async () => { box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
};

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  signedIn.id = 'u';
  lanRead = () => Promise.resolve({ data: { data: lan } });
  sessionRead = () => Promise.resolve({ data: { data: [] } });
  scan = (code) => Promise.resolve(found(code));
  api.get.mockImplementation((url: string, options?: { params: { code: string } }) =>
    url === '/scanner/lan-status' ? lanRead() : url === '/scanner/sessions' ? sessionRead()
      : url === '/products/scan' ? scan(options!.params.code) : Promise.resolve({ data: { data: { latestEventId: 0, events: [] } } }));
  view = mount();
});
afterEach(() => view.unmount());

describe('Scanner Hub', () => {
  it('never shows an unread status as off, or unread phones as none', async () => {
    lanRead = () => new Promise(() => undefined);
    sessionRead = () => new Promise(() => undefined);
    await show();
    expect(text()).toContain('Checking');
    expect(text()).not.toContain('No paired');
    view.unmount();
    view = mount();
    lanRead = () => Promise.reject(new Error('down'));
    sessionRead = () => Promise.reject(new Error('down'));
    await show();
    await waitFor(() => expect(text()).toContain('Could not read the scanner status.'));
    expect(text()).toContain('Could not load the paired phones.');
    expect(text()).not.toContain('LAN Scanner Off');
  });
  it('lets the newest scan win when an older answer arrives last, and says an unknown code', async () => {
    let late!: (value: unknown) => void;
    scan = (code) => code === 'HC-000001' ? new Promise((resolve) => { late = resolve; }) : Promise.resolve(found(code));
    await show();
    await submit('HC-000001');
    await submit('HC-000002');
    await waitFor(() => expect(text()).toContain('preview:HC-000002'));
    await act(async () => late(found('HC-000001')));
    expect(text()).toContain('preview:HC-000002');
    scan = () => Promise.resolve({ data: { data: { status: 'NOT_FOUND', normalizedCode: 'HC-999999', product: null } } });
    await submit('HC-999999');
    await waitFor(() => expect(text()).toContain('Product Not Found'));
  });
  it('keeps recent scans for the same person only, with no dead Open button', async () => {
    await show();
    await submit('HC-000001');
    await waitFor(() => expect(text()).toContain('preview:HC-000001'));
    expect(document.querySelector('[role=status] button')).toBeNull();
    view.unmount();
    view = mount();
    await show();
    expect(text()).toContain('Product HC-000001');
    view.unmount();
    view = mount();
    signedIn.id = 'someone-else';
    await show();
    expect(text()).not.toContain('Product HC-000001');
  });
  it('offers Retry when the lookup gets no answer', async () => {
    scan = () => Promise.reject(new Error('Network Error'));
    await show();
    await submit('HC-000001');
    await waitFor(() => expect(findButton('Retry / إعادة المحاولة')).toBeDefined());
    scan = (code) => Promise.resolve(found(code));
    await click('Retry / إعادة المحاولة');
    await waitFor(() => expect(text()).toContain('preview:HC-000001'));
  });
  it('asks for one pairing code on a double click and says why it was refused', async () => {
    api.post.mockRejectedValue(Object.assign(new Error('no'), { response: { status: 409, data: { error: { message: 'Turn the scanner on first' } } } }));
    await show();
    await waitFor(() => expect(text()).toContain('LAN Scanner Available'));
    const button = Array.from(document.querySelectorAll('button')).find((node) => node.textContent?.includes('إنشاء رمز'))!;
    await act(async () => { button.click(); button.click(); });
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Turn the scanner on first')));
    expect(api.post).toHaveBeenCalledTimes(1);
  });
});
