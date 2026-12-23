// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../../context/AuthContext';
import { PricingPresetsPage } from '../../pages/pricing/PricingPresetsPage';
import { pricingApi } from './api/pricing.api';
import type { PricingPreset } from './types/pricing.types';

const preset: PricingPreset = {
  id: 'r1', name: 'Fans', productType: 'Cooling', expensePercent: '10', profitPercent: '7', discountBufferPercent: '5',
  installmentMarkupPercent: '20', downPaymentPercent: '40', defaultInstallmentMonths: 4, calculationMode: 'SIMPLE', roundingMode: 'CEIL_1',
  isDefault: false, isLabelSecretAllowed: false, isActive: true, isArchived: false, notes: null,
  archivedAt: null, archivedReason: null, createdAt: '2026-01-01', updatedAt: '2026-01-01',
};

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  sessionStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const mount = async (role: 'ADMIN' | 'EMPLOYEE') => {
  vi.spyOn(pricingApi, 'labelSecretConfiguration').mockReturnValue(new Promise(() => undefined));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => root.render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={{ user: { id: 'a', username: 'admin', fullName: 'Admin', role }, accessToken: 'x', isAuthenticated: true, isLoading: false, login: vi.fn(), logout: vi.fn(), updateUser: vi.fn() }}>
        <MemoryRouter><PricingPresetsPage /></MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  ));
  await wait(20);
};
const list = (items = [preset]) => vi.spyOn(pricingApi, 'list').mockResolvedValue({ items, pagination: { page: 1, pageSize: 10, totalItems: items.length, totalPages: 1 } });
const click = (label: string, scope = 'button') => act(async () => [...document.querySelectorAll<HTMLButtonElement>(scope)]
  .find((item) => item.textContent === label || item.getAttribute('aria-label') === label)!.click());

it('lists active presets ten at a time, and only an admin can add one', async () => {
  const api = list();
  await mount('EMPLOYEE');
  expect(api).toHaveBeenCalledWith({ search: undefined, isActive: true, page: 1, pageSize: 10 });
  expect(host.textContent).toContain('Fans');
  expect(host.textContent).not.toContain('New Pricing Preset');
  expect(host.textContent).not.toContain('Label Secret Pricing');
});

it('previews the saved rates and saves them unchanged', async () => {
  list();
  const calculate = vi.spyOn(pricingApi, 'calculate').mockReturnValue(new Promise(() => undefined));
  const update = vi.spyOn(pricingApi, 'update').mockResolvedValue(preset);
  await mount('ADMIN');
  await click('Actions for Fans');
  await click('Edit', '[role="menuitem"]');
  await wait(400);
  expect(calculate).toHaveBeenLastCalledWith({
    costPrice: '100.00', installmentMonths: 4,
    overrides: { expensePercent: '10', profitPercent: '7', discountBufferPercent: '5', installmentMarkupPercent: '20', downPaymentPercent: '40', calculationMode: 'SIMPLE', roundingMode: 'CEIL_1' },
  });

  // Without a reason nothing is sent and the dialog stays.
  await click('Save / حفظ');
  expect(update).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Check the highlighted fields');

  const reason = [...document.querySelectorAll('[role="dialog"] textarea')].at(-1) as HTMLTextAreaElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(reason, 'Season change');
    reason.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Save / حفظ');
  expect(update).toHaveBeenCalledWith('r1', {
    name: 'Fans', productType: 'Cooling', expensePercent: '10', profitPercent: '7', discountBufferPercent: '5',
    installmentMarkupPercent: '20', downPaymentPercent: '40', defaultInstallmentMonths: 4,
    calculationMode: 'SIMPLE', roundingMode: 'CEIL_1', notes: null, reason: 'Season change',
  });
});
