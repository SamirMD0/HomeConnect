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
