// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { auth, worklist } = vi.hoisted(() => ({
  auth: { user: { role: 'ACCOUNTANT' } },
  worklist: vi.fn(),
}));
vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../components/ui/Modal', () => ({ Modal: ({ children, isOpen, onClose, title }: { children: React.ReactNode; isOpen: boolean; onClose: () => void; title: string }) => isOpen ? <div role="dialog">{children}<button onClick={onClose}>Close {title}</button></div> : null }));
vi.mock('../receivables/hooks/useReceivables', () => ({ useReceivables: worklist, receivablesQueryKeyPrefix: ['receivables'] }));
vi.mock('../customer-communication/hooks/useWhatsAppMessage', () => ({ useWhatsAppMessage: ({ onWhatsAppOpened }: { onWhatsAppOpened: () => void }) => ({ state: {}, actions: { openWhatsApp: onWhatsAppOpened } }) }));
vi.mock('../customer-communication/components/WhatsAppMessageComposer', () => ({ WhatsAppMessageComposer: ({ actions }: { actions: { openWhatsApp: () => void } }) => <button onClick={actions.openWhatsApp}>Open WhatsApp</button> }));
import { FollowUpButton, FollowUpFilters, LogResultDialog } from './FollowUp';
import { collectionsApi, defaultCollectionFilter } from './collections.api';
import { AccountsReceivablePage } from '../../pages/AccountsReceivablePage';

type Detail = Awaited<ReturnType<typeof collectionsApi.customer>>;
const detail = (followUps: Detail['followUps']) => ({ followUps, promises: [] } as unknown as Detail);
const reminded = { id: 'f2', outcome: 'REMINDED' as const, channel: 'CALL', businessDate: '2026-12-07', note: null, voidedAt: null };
let root: Root;
let container: HTMLDivElement;
const customer = { id: 'c1', name: 'Rami', phone: '70123456', branchId: 'b1' };
const mount = async (element: React.ReactNode) => { await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{element}</MemoryRouter></QueryClientProvider>); }); };
const click = async (label: string) => {
  // Bilingual buttons put the English in their first span; match on that.
  const target = [...container.querySelectorAll('button')].find(button => button.textContent === label || button.firstElementChild?.textContent === label
    || button.firstChild?.textContent?.trim() === label);
  expect(target, label).toBeTruthy();
  await act(async () => { target!.click(); });
};
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  auth.user.role = 'ACCOUNTANT';
  vi.spyOn(collectionsApi, 'log').mockResolvedValue({ success: true });
  vi.spyOn(collectionsApi, 'customer').mockResolvedValue(detail([]));
  vi.spyOn(collectionsApi, 'void').mockResolvedValue({ success: true });
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

describe('Log result', () => {
  it('saves No answer in one click using Call and the row branch', async () => {
    const onSaved = vi.fn(), onClose = vi.fn();
    await mount(<LogResultDialog customer={customer} outstanding="100.00" overdueAmount="40.00" onSaved={onSaved} onClose={onClose} />);
    await click('No answer');
    expect(collectionsApi.log).toHaveBeenCalledWith({ customerId: 'c1', outcome: 'NO_ANSWER', channel: 'CALL', note: undefined }, 'b1');
    expect(onSaved).toHaveBeenCalledOnce(); expect(onClose).toHaveBeenCalledOnce();
  });
  it('saves Reminded in one click', async () => {
    await mount(<LogResultDialog customer={customer} outstanding="100.00" overdueAmount="40.00" onSaved={() => {}} onClose={() => {}} />);
    await click('Reminded'); expect(collectionsApi.log).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'REMINDED', channel: 'CALL' }), 'b1');
  });
  it('prefills Promised and saves the chosen amount and date', async () => {
    await mount(<LogResultDialog customer={customer} outstanding="100.00" overdueAmount="40.00" onSaved={() => {}} onClose={() => {}} />);
    // Each outcome shows its Arabic under the English, smaller and gray.
    const arabic = container.querySelector('button span[lang="ar"]');
    expect(arabic?.textContent).toBe('تم التذكير');
    expect(arabic?.className).toContain('text-slate-500');
    await click('Promised');
    expect(container.querySelector('input[inputmode="decimal"]')?.getAttribute('value')).toBe('40.00');
    expect(collectionsApi.log).not.toHaveBeenCalled();
    await click('Save follow-up');
    expect(collectionsApi.log).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'PROMISED', promise: { amount: '40.00', date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) } }), 'b1');
  });
  it('clears a mistaken pick with Not contacted, saving nothing', async () => {
    const onClose = vi.fn();
    await mount(<LogResultDialog customer={customer} outstanding="100.00" overdueAmount="40.00" onSaved={() => {}} onClose={onClose} />);
    const notContacted = () => [...container.querySelectorAll('button')].find(button => button.firstElementChild?.textContent === 'Not contacted');
    expect(notContacted()?.getAttribute('aria-pressed')).toBe('true');
    await click('Promised');
    expect(container.querySelector('input[inputmode="decimal"]')).not.toBeNull();
    expect(notContacted()?.getAttribute('aria-pressed')).toBe('false');
    await click('Not contacted');
    expect(container.querySelector('input[inputmode="decimal"]')).toBeNull();
    expect(notContacted()?.getAttribute('aria-pressed')).toBe('true');
    expect(collectionsApi.log).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
  it('lets an admin undo the last saved result with Not contacted', async () => {
    auth.user.role = 'ADMIN';
    vi.mocked(collectionsApi.customer).mockResolvedValue(detail([reminded, { ...reminded, id: 'f1', outcome: 'NO_ANSWER', voidedAt: '2026-12-06T10:00:00Z' }]));
    const onSaved = vi.fn(), onClose = vi.fn();
    await mount(<LogResultDialog customer={customer} outstanding="100.00" overdueAmount="40.00" onSaved={onSaved} onClose={onClose} />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain('Undo Reminded · 07/12/2026');
    await click('Not contacted');
    expect(collectionsApi.void).toHaveBeenCalledWith('f2', 'b1');
    expect(collectionsApi.log).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledOnce(); expect(onClose).toHaveBeenCalledOnce();
  });
  it('does not let an accountant undo a saved result', async () => {
    vi.mocked(collectionsApi.customer).mockResolvedValue(detail([reminded]));
    await mount(<LogResultDialog customer={customer} outstanding="100.00" overdueAmount="40.00" onSaved={() => {}} onClose={() => {}} />);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain('only an admin can undo');
    const notContacted = [...container.querySelectorAll('button')].find(button => button.firstElementChild?.textContent === 'Not contacted');
    expect(notContacted?.disabled).toBe(true);
    expect(collectionsApi.void).not.toHaveBeenCalled();
  });
  it('accepts a past promised date by moving the call date back, and the Save button is readable', async () => {
    await mount(<LogResultDialog customer={customer} outstanding="100.00" overdueAmount="40.00" onSaved={() => {}} onClose={() => {}} />);
    await click('Promised');
    const [callDate, promiseDate] = [...container.querySelectorAll<HTMLInputElement>('input[type="date"]')];
    const today = callDate.value;
    const past = new Date(`${today}T12:00:00Z`); past.setUTCDate(past.getUTCDate() - 3);
    const pastDate = past.toISOString().slice(0, 10);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(promiseDate, pastDate);
      promiseDate.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(callDate.value).toBe(pastDate);
    expect(container.textContent).toContain('Logging a past call');
    const save = [...container.querySelectorAll('button')].find(button => button.textContent === 'Save follow-up')!;
    expect(save.className).toContain('bg-brand-600');
    expect(save.className).not.toContain('bg-white');
    expect(save.querySelector('[lang="ar"]')).toBeNull();
    await click('Save follow-up');
    expect(collectionsApi.log).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'PROMISED', contactedOn: pastDate, promise: { amount: '40.00', date: pastDate } }), 'b1');
  });
  it('validates Promised before sending and uses the next due amount when no amount is overdue', async () => {
    await mount(<LogResultDialog customer={customer} outstanding="100.00" overdueAmount="0.00" nextDueAmount="120.00" onSaved={() => {}} onClose={() => {}} />);
    await click('Promised'); await click('Save follow-up');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('no more than outstanding');
    expect(collectionsApi.log).not.toHaveBeenCalled();
  });
  it('hides logging from employees and offers it to accountants', async () => {
    auth.user.role = 'EMPLOYEE'; await mount(<FollowUpButton customer={customer} />);
    expect(container.textContent).not.toContain('Log result');
    auth.user.role = 'ACCOUNTANT'; await mount(<FollowUpButton customer={customer} />);
    expect(container.textContent).toContain('Log result');
  });
  it('asks for confirmation after opening WhatsApp and logs only after Yes', async () => {
    await mount(<LogResultDialog customer={customer} outstanding="100.00" overdueAmount="40.00" onSaved={() => {}} onClose={() => {}} />);
    await click('Send WhatsApp reminder'); await click('Open WhatsApp');
    expect(collectionsApi.log).not.toHaveBeenCalled();
    await click('Close Send WhatsApp reminder');
    expect(container.textContent).toContain('Did you send it?');
    await click('Yes');
    expect(collectionsApi.log).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'REMINDED', channel: 'WHATSAPP' }), 'b1');
  });
});

describe('follow-up worklist filters', () => {
  it('shows all eight chips with counts, and passes the selected filter', async () => {
    const onChange = vi.fn();
    await mount(<FollowUpFilters counts={{ contactToday: 7, brokePromise: 2 }} selected="contactToday" onChange={onChange} />);
    expect(container.textContent).toContain('Contact today 7'); expect(container.textContent).toContain('Broke a promise 2');
    const chips = [...container.querySelectorAll('button')];
    expect(chips).toHaveLength(9); expect(chips[1]?.getAttribute('aria-pressed')).toBe('true');
    expect([...container.querySelectorAll('button span[lang="ar"]')].map(span => span.textContent)).toEqual(
      ['كل الزبائن', 'للمتابعة اليوم', 'يستحق قريبًا', 'وعد بالدفع', 'لم يفِ بالوعد', 'لا رد', 'تعذّر الوصول', 'معترض', 'ملتزم بالدفع']);
    await click('Broke a promise 2'); expect(onChange).toHaveBeenCalledWith('brokePromise');
  });
  it('opens on Contact today when count is positive, then allows clearing it', async () => {
    worklist.mockReturnValue({ data: { followUpCounts: { contactToday: 7 }, summary: { collectedMonth: '2026-12', collectedAmount: '0.00', collectedCustomers: 0, dueNext30Amount: '0.00', dueNext30Customers: 0, over90Amount: '0.00', over90Customers: 0, customerCount: 7, customersWithBalance: 7, customersOverdue: 7, atRiskCount: 0, totalOutstanding: '700.00', totalOverdue: '700.00' }, items: [], pagination: { page: 1, totalPages: 1, total: 0 } }, isLoading: false, isError: false, refetch: vi.fn() });
    await mount(<AccountsReceivablePage />);
    expect(worklist).toHaveBeenLastCalledWith(expect.objectContaining({ followUp: 'contactToday' }));
    await click('All customers'); expect(worklist).toHaveBeenLastCalledWith(expect.objectContaining({ followUp: undefined }));
    expect(defaultCollectionFilter(7, undefined, true)).toBeUndefined();
    const links = [...container.querySelectorAll('nav[aria-label="Monthly collection reports"] a')].map(link => [link.textContent, link.getAttribute('href')]);
    expect(links).toEqual([['Customers who paid', '/reports/customers-paid'], ['Customers who did not pay', '/reports/customers-not-paid']]);
  });
});
