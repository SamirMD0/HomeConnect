import { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect } from 'vitest';
import type { Mock } from 'vitest';
import { NewSalePage } from '../../../pages/sales-orders/NewSalePage';
import { branchScope, type mount, waitFor } from '../../customers/test-dom';
import type { BranchScopeContextValue } from '../../branches/scope/BranchScopeProvider';

/** Drives the New sale page in jsdom. The two pickers are stubbed by the test files. */

export function newSaleGet(url: string, config?: { params?: { currency?: string } }) {
  if (url.endsWith('/new-sale/rate')) return { data: { data: { rate: '89500', effectiveFrom: '2026-01-01T00:00:00.000Z' } } };
  if (url.endsWith('/new-sale/boxes')) {
    const currency = config?.params?.currency;
    return { data: { data: [{ id: `box-${currency}`, name: `My ${currency} box`, kind: 'CUSTODY', currency, isDefault: true }] } };
  }
  if (url.endsWith('/new-sale/stock')) {
    const rows = [
      { productId: 'p1', branches: [{ id: 'b1', name: 'Saida', quantity: 5 }, { id: 'b2', name: 'Tyre', quantity: 2 }] },
      { productId: 'p2', branches: [{ id: 'b1', name: 'Saida', quantity: 0 }, { id: 'b2', name: 'Tyre', quantity: 4 }] },
    ];
    return { data: { data: rows } };
  }
  return { data: { data: null } };
}

export const openNewSale = (view: ReturnType<typeof mount>, scope: BranchScopeContextValue = branchScope('b1'), extra?: React.ReactNode) => view.render(
  <MemoryRouter initialEntries={['/sales-orders/new']}>
    {extra}
    <Routes>
      <Route path="/sales-orders/new" element={<NewSalePage />} />
      <Route path="*" element={<p>left the sale</p>} />
    </Routes>
  </MemoryRouter>,
  scope,
);

export const buttonWith = (text: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent?.includes(text));

export async function press(text: string) {
  const button = buttonWith(text);
  expect(button, `button containing "${text}"`).toBeDefined();
  await act(async () => button!.click());
}

export const field = (label: string) => document.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`);

export function labelled(label: string) {
  const found = Array.from(document.querySelectorAll('label')).find((item) => item.textContent?.replace('*', '').trim() === label);
  expect(found, `label "${label}"`).toBeDefined();
  return document.getElementById(found!.htmlFor) as HTMLInputElement;
}

/** Waits until a box was filled in and the sale can be saved. */
export const ready = (text: string) => waitFor(() => {
  expect(buttonWith(text)?.disabled, `"${text}" can be pressed`).toBe(false);
  document.querySelectorAll<HTMLSelectElement>('[aria-label="Box"]').forEach((select) => expect(select.value).not.toBe(''));
});

export const posted = (post: Mock) => post.mock.calls.map(([url, body]) => [url, { ...body, idempotencyKey: '<key>' }]);
