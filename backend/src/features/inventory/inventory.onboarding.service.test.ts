import { describe, expect, it } from 'vitest';
import { InventoryService } from './inventory.service';
import { randomUUID } from 'node:crypto';
const id = '11111111-1111-4111-8111-111111111111';
const admin = { userId: id, role: 'ADMIN' };
const context = { branchScope: { mode: 'single' as const, branchIds: [id] } };
describe('branch batch opening request boundaries', () => {
  it('rejects one invalid count in 100 unique rows before any database access', async () => {
    const items = Array.from({ length: 100 }, (_, i) => ({ productId: randomUUID(), openingCount: i === 49 ? 100001 : 0 }));
    await expect(InventoryService.batchVerifyOpeningCount({ items }, admin, context)).rejects.toThrow(/must not exceed/);
  });
  it('requires a selected branch even for dry runs', async () => {
    await expect(InventoryService.batchVerifyOpeningCount({ dryRun: true, items: [{ productId: id, openingCount: 1 }] }, admin)).rejects.toMatchObject({ code: 'BRANCH_SELECTION_REQUIRED' });
  });
  it('rejects duplicate products before any write', async () => {
    const item = { productId: id, openingCount: 1 };
    await expect(InventoryService.batchVerifyOpeningCount({ items: [item, item] }, admin, context)).rejects.toThrow(/unique/);
  });
  it('rejects empty and oversized batches before any write', async () => {
    await expect(InventoryService.batchVerifyOpeningCount({ items: [] }, admin, context)).rejects.toThrow(/1 to 100/);
    await expect(InventoryService.batchVerifyOpeningCount({ items: Array.from({length: 101}, (_,i) => ({ productId: String(i), openingCount: 0 })) }, admin, context)).rejects.toThrow(/1 to 100/);
  });
});
