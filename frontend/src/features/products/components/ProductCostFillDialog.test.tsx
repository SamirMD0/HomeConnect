// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProductCostFillDialog } from './ProductCostFillDialog';

const { preview, apply } = vi.hoisted(() => ({ preview: vi.fn(), apply: vi.fn() }));
vi.mock('../hooks/useProducts', () => ({
  usePreviewCostFill: () => ({ isPending: false, mutateAsync: preview }),
  useApplyCostFill: () => ({ isPending: false, mutateAsync: apply }),
}));
vi.mock('../../../components/ui/Modal', () => ({
  Modal: ({ children, footer }: { children: React.ReactNode; footer: React.ReactNode }) => <div>{children}{footer}</div>,
}));

const option = (costUsd: string, nameMatches = true) => ({ costUsd, origin: 'CSV', code: 'C', name: 'Source', nameMatches });
const row = (productId: string, status: string, reason: string | null, options: unknown[]) => ({ productId, sku: 'S', code: 'C', name: productId, brand: null, status, reason, options });
let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  preview.mockReset().mockResolvedValue({
    rows: [row('same', 'MATCH', null, [option('9.00')]), row('other-name', 'CHECK', 'NAME_DIFFERS', [option('3.00', false)]), row('two-costs', 'CHECK', 'DIFFERENT_COSTS', [option('4.00'), option('5.00')])],
    counts: { missing: 4, matched: 1, check: 2, notFound: 1, otherCurrency: 0, fileCosts: 0, fileWithoutCost: 0 },
  });
  apply.mockReset().mockResolvedValue({ filled: 2, skipped: 0 });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<ProductCostFillDialog open onClose={() => undefined} />));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it('ticks only clear matches and saves the cost the admin picks', async () => {
  expect(preview).toHaveBeenCalledTimes(1);
  const boxes = [...host.querySelectorAll<HTMLInputElement>('tbody input[type=checkbox]')];
  expect(boxes.map((box) => box.checked)).toEqual([true, false, false]);
  const select = host.querySelector('select')!;
  await act(async () => { select.value = '5.00'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('Fill 2 costs'))!.click(); });
  expect(apply).toHaveBeenCalledWith([{ productId: 'same', costUsd: '9.00' }, { productId: 'two-costs', costUsd: '5.00' }]);
});
