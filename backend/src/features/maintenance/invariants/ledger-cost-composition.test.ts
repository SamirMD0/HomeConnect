import { describe, expect, it, vi } from 'vitest';
const {costChecks, stock, financial} = vi.hoisted(() => ({costChecks: vi.fn(), stock: vi.fn(), financial: vi.fn()}));
vi.mock('./inventory-cost-invariants', () => ({inventoryCostChecks: costChecks}));
vi.mock('./branch-stock-invariants', () => ({branchStockChecks: vi.fn().mockResolvedValue([])}));
vi.mock('../../inventory/inventory.service', () => ({InventoryService: {getStockIntegrity: stock}}));
vi.mock('../../reports/rows/report-rows.service', () => ({ReportRowsService: {get: financial}}));
import { LedgerInvariantsService } from './ledger-invariants';

describe('ledger report cost checks', () => {
  it('includes the inventory check result and its failure count without changing it', async () => {
    const check = {key: 'INVENTORY_AVERAGE_EQUALS_VALUE', kind: 'INVARIANT', description: 'Average cost matches inventory value',
      status: 'FAILED', count: 1, rows: [{productId: 'p', averageCostUsd: '333.333334', expectedAverageCostUsd: '333.333333'}]};
    costChecks.mockResolvedValue([check]);
    stock.mockResolvedValue({items: []});
    financial.mockResolvedValue({data: {rows: []}});
    const client = {$queryRaw: vi.fn().mockResolvedValue([]), branch: {findMany: vi.fn().mockResolvedValue([])}};
    const report = await LedgerInvariantsService.getReport(client as never);
    expect(costChecks).toHaveBeenCalledWith(client);
    expect(report.checks.find(row => row.key === 'INVENTORY_AVERAGE_EQUALS_VALUE')).toEqual(check);
    expect(report.failed).toBe(1);
    expect(report.exceptions).toBe(0);
  });
});
