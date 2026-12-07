import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { StockReadService } from '../backend/src/features/inventory/stock-read.service';
import { ProductsService } from '../backend/src/features/service/products/products.service';
import { InventoryService } from '../backend/src/features/inventory/inventory.service';

async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/homeconnect_test_phase2a') throw new Error('Only the local Phase 2A database is allowed');
  const phase = process.argv[2]; if (!['before', 'after'].includes(phase)) throw new Error('Use before or after');
  const db = new PrismaClient();
  const fixtureFile = 'node_modules/.cache/home-connect/phase2a-speed-fixture.json';
  mkdirSync('node_modules/.cache/home-connect', { recursive: true });
  const fixture: { admin: string; staff: string; branches: string[]; ids: string[] } = existsSync(fixtureFile) ? JSON.parse(readFileSync(fixtureFile, 'utf8')) : { admin: randomUUID(), staff: randomUUID(), branches: [randomUUID(), randomUUID(), randomUUID()], ids: [] };
  try {
    if (!fixture.ids.length) {
      await db.user.createMany({ data: [{ id: fixture.admin, username: fixture.admin, password: 'unused', fullName: 'Benchmark admin fixture', role: 'ADMIN' }, { id: fixture.staff, username: fixture.staff, password: 'unused', fullName: 'Benchmark staff fixture', role: 'ACCOUNTANT' }] });
      await db.branch.createMany({ data: fixture.branches.map(id => ({ id, code: id, name: `Benchmark branch ${id}`, createdById: fixture.admin })) });
      await db.userBranchAccess.createMany({ data: fixture.branches.map(branchId => ({ userId: fixture.staff, branchId, grantedById: fixture.admin })) });
      const openedAt = new Date('2026-01-01T00:00:00Z');
      for (let offset = 0; offset < 5000; offset += 250) {
        const ids = Array.from({ length: 250 }, () => randomUUID()); fixture.ids.push(...ids);
        await db.product.createMany({ data: ids.map((id, i) => ({ id, sku: `P2A-BENCH-${String(offset + i).padStart(5, '0')}`, name: `P2A benchmark fixture ${String(offset + i).padStart(5, '0')}`, model: 'Made-up benchmark', trackStock: true, lowStockThreshold: 2, stockQuantity: 13 + (offset + i) % 5, createdById: fixture.admin })) });
        await db.productBranchStock.createMany({ data: ids.flatMap((productId, i) => fixture.branches.map((branchId, b) => ({ productId, branchId, quantity: b === 0 ? (offset + i) % 5 : b === 1 ? 13 : 0, openedAt, openedById: fixture.admin }))) });
        await db.stockMovement.createMany({ data: ids.flatMap((productId, i) => [{ productId, branchId: fixture.branches[1], movementType: 'OPENING_BALANCE' as const, quantityChange: 13, quantityBefore: 0, quantityAfter: 13, reason: 'Made-up benchmark opening', createdById: fixture.admin }, ...((offset + i) % 5 ? [{ productId, branchId: fixture.branches[0], movementType: 'BRANCH_OPENING' as const, quantityChange: (offset + i) % 5, quantityBefore: 0, quantityAfter: (offset + i) % 5, reason: 'Made-up benchmark opening', createdById: fixture.admin }] : [])] ) });
      }
      writeFileSync(fixtureFile, JSON.stringify(fixture));
    }
    if (await db.product.count({ where: { id: { in: fixture.ids } } }) !== 5000) throw new Error('Incomplete benchmark fixture');
    await db.product.updateMany({ where: { id: { in: fixture.ids } }, data: { brand: 'Phase2A benchmark fixture' } });
    const viewer = { userId: fixture.staff, role: 'ACCOUNTANT' };
    const scope = { mode: 'single' as const, branchIds: [fixture.branches[0]] };
    // Use an exact catalog brand rather than search: the existing shared fuzzy
    // search intentionally caps matching IDs at 2,000, undercounting this fixture.
    const query = { brand: 'Phase2A benchmark fixture', isActive: true, hasBarcode: undefined, trackStock: undefined, page: 1, pageSize: 25, sortBy: 'name' as const, sortOrder: 'asc' as const };
    const list = async (stockStatus?: 'LOW_STOCK') => {
      const selection = await StockReadService.catalogSelection(viewer, scope, stockStatus);
      const result = await ProductsService.list({ ...query, stockStatus }, viewer, selection);
      const views = await StockReadService.getMany(result.items.map(row => row.id), viewer, scope);
      if (result.items.length !== 25 || result.total !== (stockStatus ? 2000 : 5000)) { console.log('Unexpected benchmark list counts', stockStatus ?? 'all', result.items.length, result.total); throw new Error('Invalid list benchmark'); }
      if (stockStatus && [...views.values()].some(row => row.quantity < 1 || row.quantity > 2)) throw new Error('Stock filter used another branch quantity');
    };
    const operations = { productList: () => list(), stockFilter: () => list('LOW_STOCK'), inventoryList: async () => {
      const result = await StockReadService.products({ search: 'P2A benchmark fixture', pageSize: 25 }, viewer, scope);
      if (result.total !== 5000 || result.items.length !== 25) throw new Error('Invalid inventory paging');
    }, summary: async () => {
      const result = await InventoryService.getInventorySummary(viewer, scope);
      if (result.totalUnits !== 10000 || result.lowStockProducts !== 2000) throw new Error('Invalid selected-branch summary');
    } };
    const samples: Record<string, number[]> = {};
    for (const [name, work] of Object.entries(operations)) {
      samples[name] = [];
      for (let i = 0; i < 3; i++) { const start = performance.now(); await work(); samples[name].push(Math.round((performance.now() - start) * 10) / 10); }
      console.log(name, JSON.stringify(samples[name]));
    }
    const result = { phase, fixtureProducts: 5000, fixtureBranches: 3, scope: 'one selected branch; accountant has all three grants', pageSize: 25, samples, medianMs: Object.fromEntries(Object.entries(samples).map(([name, times]) => [name, [...times].sort((a,b) => a-b)[1]])) };
    mkdirSync('docs/reviews/phase2a-review', { recursive: true });
    writeFileSync(`docs/reviews/phase2a-review/speed-${phase}.json`, JSON.stringify(result, null, 2) + '\n');
  } finally { await db.$disconnect(); const { prisma } = await import('../backend/src/lib/prisma'); await prisma.$disconnect(); }
}
main().catch(() => { console.error('Benchmark failed; database details suppressed.'); process.exitCode = 1; });
