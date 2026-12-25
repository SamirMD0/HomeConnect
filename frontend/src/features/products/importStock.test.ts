import { expect, it } from 'vitest';
import { importStock } from './importStock';
import type { ProductImportPreviewRow } from './types/product.types';

it('shows counted stock, combined units and every skipped row', () => {
  const rows = [3,2].map((quantity,i) => ({
    rowNumber: i + 1, quantity, status: 'CONFLICT',
    matches: [{ id: 'p', branchStock: [{ branchId: 'a', counted: true, quantity: 9 }] }],
  })) as ProductImportPreviewRow[];
  const choices = {
    1: { rowNumber: 1, action: 'MERGE' as const, targetProductId: 'p', inventoryAction: 'OPEN_BRANCH' as const },
    2: { rowNumber: 2, action: 'COMBINE' as const, targetRowNumber: 1 },
  };
  expect(importStock(rows, choices, 'a')).toMatchObject({ skipped: 5, saved: 0, omitted: rows });
  expect(importStock(rows, choices, 'b').details.get(1)).toMatchObject({ now: 'Not counted', after: 5 });
  const replace = importStock(rows, { ...choices, 1: { ...choices[1], inventoryAction: 'RECONCILE' } }, 'a');
  expect(replace.details.get(1)).toMatchObject({ now: 9, after: 5, sum: '3 + 2 = 5' });
  expect(replace.saved).toBe(5);
});

it('replaces one warehouse only when the file stands in it, and leaves the rest of the branch', () => {
  const row = { rowNumber: 1, quantity: 4, status: 'CONFLICT', matches: [{ id: 'p', branchStock: [{ branchId: 'a', counted: true, quantity: 10, warehouses: [{ id: 'w1', quantity: 2 }] }] }] } as unknown as ProductImportPreviewRow;
  const choice = { 1: { rowNumber: 1, action: 'MERGE' as const, targetProductId: 'p', inventoryAction: 'RECONCILE' as const } };
  expect(importStock([row], choice, 'a').details.get(1)).toEqual({ now: 10, after: 4, sum: '', quantity: 4 });
  expect(importStock([row], choice, 'a', 'w1').details.get(1)).toMatchObject({ now: 10, after: 12, place: { now: 2, after: 4 } });
  // A warehouse that holds none of it yet.
  expect(importStock([row], choice, 'a', 'w2').details.get(1)).toMatchObject({ now: 10, after: 14, place: { now: 0, after: 4 } });
  expect(importStock([row], { 1: { ...choice[1], inventoryAction: 'KEEP' } }, 'a', 'w1').details.get(1)).toEqual({ now: 10, after: 10, sum: '', quantity: 4 });
});
