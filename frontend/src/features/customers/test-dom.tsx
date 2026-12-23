import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { expect, vi } from 'vitest';
import type { Branch } from '../branches/branches';
import { BranchScopeContext, type BranchScopeContextValue } from '../branches/scope/BranchScopeProvider';

/** Small DOM helpers for the customer screens' jsdom tests. */

const branch = (id: string, code: string, name: string): Branch => ({ id, code, name, address: null, phone: null, isActive: true });
export const branches = [branch('b1', 'SAIDA', 'Saida'), branch('b2', 'TYRE', 'فرع صور')];

export const branchScope = (kind: 'all' | 'b1' | 'b2' = 'b1'): BranchScopeContextValue => ({
  ready: true,
  branches,
  selection: kind === 'all' ? { kind: 'all' } : { kind: 'branch', branchId: kind },
  selectedBranch: branches.find((item) => item.id === kind) ?? null,
  select: () => undefined,
});

export function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root: Root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return {
    host,
    client,
    async render(node: React.ReactNode, scope: BranchScopeContextValue = branchScope()) {
      await act(async () => root.render(
        <QueryClientProvider client={client}>
          <BranchScopeContext.Provider value={scope}>{node}</BranchScopeContext.Provider>
        </QueryClientProvider>,
      ));
    },
    unmount() {
      act(() => root.unmount());
      client.clear();
      host.remove();
      document.body.replaceChildren();
    },
  };
}

/** Lets promises, timers and exit animations run. */
export const settle = (ms = 0) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });

export async function waitFor(check: () => void) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      check();
      return;
    } catch (error) {
      if (attempt > 100) throw error;
      await settle(10);
    }
  }
}

export const findButton = (label: string, within: ParentNode = document) =>
  Array.from(within.querySelectorAll<HTMLElement>('button, a, [role="menuitem"], [role="tab"]')).find(
    (element) => element.getAttribute('aria-label') === label || element.textContent?.trim() === label,
  );

export async function click(label: string, within: ParentNode = document) {
  const element = findButton(label, within);
  expect(element, `button "${label}"`).toBeDefined();
  await act(async () => element!.click());
}

export async function type(element: Element | null, value: string) {
  expect(element, 'field to type into').toBeTruthy();
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
    : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    element!.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

export const press = (key: string) => act(async () => {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
});

export const dialog = (name: string) =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')).find(
    (element) => element.querySelector('h2')?.textContent === name,
  );
