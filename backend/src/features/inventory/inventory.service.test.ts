import { beforeEach, describe, expect, it, vi } from 'vitest';
const { repository } = vi.hoisted(() => ({ repository: { stockIntegrity: vi.fn() } }));
vi.mock('./inventory.repository', () => ({ InventoryRepository: repository }));
import { InventoryService } from './inventory.service';
const id = '11111111-1111-4111-8111-111111111111';
const user = { userId: id, role: 'ADMIN' };
const context = { branchScope: { mode: 'single' as const, branchIds: [id] } };
describe('inventory request boundaries', () => {
  beforeEach(() => vi.clearAllMocks());
  it('refuses All even for a single-branch user before reading or changing stock', async () => {
    await expect(InventoryService.addStock(id, { quantity: 1, reason: 'Delivery' }, user, { branchScope: { mode: 'all', branchIds: [id] } })).rejects.toMatchObject({ code: 'BRANCH_SELECTION_REQUIRED' });
  });
  it.each([0, -1, 0.5, 100001])('refuses an invalid delta %s before a transaction', async (quantity) => {
    await expect(InventoryService.addStock(id, { quantity, reason: 'Delivery' }, user, context)).rejects.toThrow();
  });
  it('requires a reason and a whole nonnegative count', async () => {
    await expect(InventoryService.addStock(id, { quantity: 1, reason: '  ' }, user, context)).rejects.toThrow('Reason is required');
    await expect(InventoryService.correctStockCount(id, { targetTotal: -1, reason: 'Count' }, user, context)).rejects.toThrow(/negative/);
  });
  it('reports all four integrity states without counting NOT_IN_INVENTORY as pending', async () => {
    repository.stockIntegrity.mockResolvedValue([
      { productId: 'a', status: 'OK' },
      { productId: 'n', status: 'NOT_IN_INVENTORY' },
      { productId: 'b', status: 'PENDING_ONBOARDING' },
      { productId: 'c', status: 'MISMATCH' },
    ]);
    await expect(InventoryService.getStockIntegrity()).resolves.toEqual(expect.objectContaining({
      available: true,
      totalProducts: 4,
      ok: 1,
      notInInventory: 1,
      pendingOnboarding: 1,
      mismatch: 1,
      items: [
        expect.objectContaining({ productId: 'n' }),
        expect.objectContaining({ productId: 'b' }),
        expect.objectContaining({ productId: 'c' }),
      ],
    }));
  });

  it('returns a safe maintenance result when the inventory migration is still pending', async () => {
    repository.stockIntegrity.mockRejectedValueOnce(new Error('relation stock_movements does not exist'));
    await expect(InventoryService.getMaintenanceStockIntegrity()).resolves.toEqual(expect.objectContaining({
      available: false,
      message: expect.stringContaining('database update'),
    }));
  });


});
