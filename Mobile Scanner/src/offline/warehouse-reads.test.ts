import { beforeEach, describe, expect, it } from 'vitest';
import { memoryDb } from './testing/memory-db';
import { applyRecords } from './record-store';
import { CloudDataSource } from './data-source';
import type { LocalDb } from './local-db';

/**
 * The records are stored with `applyRecords`, which is what every earlier app
 * version ran on whatever the PC sent: a phone that synced them before the update
 * reads them now without another copy.
 */
let db: LocalDb;
let source: CloudDataSource;
const change = (entity: string, data: Record<string, any>, op: 'upsert' | 'delete' = 'upsert') =>
  applyRecords(db, 'records', [{ entity, id: data.id, branchId: data.branchId ?? null, op, data: op === 'delete' ? null : data, rev: '1' } as any]);
const read = (path: string, branch?: string) =>
  source.read(`https://relay.example/api/v1${path}`, branch ? { headers: { 'X-Branch-Scope': branch } } : {});
const warehouse = (id: string, branchId: string, name: string, isActive = true) =>
  ({ id, branchId, name, contact: null, phone: null, capacity: 100, isActive, createdAt: '2026-12-01T00:00:00.000Z' });
const stock = (id: string, warehouseId: string, branchId: string, quantity: number) => ({ id, warehouseId, branchId, productId: 'fan', quantity });

beforeEach(async () => {
  db = await memoryDb();
  source = new CloudDataSource(db, ['a', 'b']);
  await change('branch', { id: 'a', branchId: 'a', name: 'Main' });
  await change('branch', { id: 'b', branchId: 'b', name: 'South' });
  await change('product', { id: 'fan', name: 'Desk fan', model: 'F1', sku: 'FAN', barcode: '1', trackStock: true, stockQuantity: 14,
    branchQuantities: [{ branchId: 'a', quantity: 10 }, { branchId: 'b', quantity: 4 }] });
  await change('warehouse', warehouse('w1', 'a', 'Back store'));
  await change('warehouse', warehouse('w2', 'a', 'Closed store', false));
  await change('warehouse_stock', stock('s1', 'w1', 'a', 6));
});

describe('warehouse records synced before the update', () => {
  it('splits a branch total into shop floor and active warehouses', async () => {
    const places = await read('/inventory/warehouses/products/fan', 'a');
    expect(places.branches).toEqual([{ branchId: 'a', branchName: 'Main', total: 10, shopFloor: 4, warehouses: [{ id: 'w1', name: 'Back store', quantity: 6 }] }]);
  });
  it('leaves a branch without a warehouse as its total', async () => {
    const places = await read('/inventory/warehouses/products/fan', 'b');
    expect(places.branches).toEqual([{ branchId: 'b', branchName: 'South', total: 4, shopFloor: 4, warehouses: [] }]);
  });
  it('lists warehouses with what they hold', async () => {
    const list = await read('/inventory/warehouses', 'a');
    expect(list.map((row: any) => [row.name, row.used, row.products, row.utilization, row.branchName])).toEqual([
      ['Back store', 6, 1, 6, 'Main'], ['Closed store', 0, 0, 0, 'Main']]);
    expect(await read('/inventory/warehouses', 'b')).toEqual([]);
  });
  it('drops an emptied warehouse row', async () => {
    await change('warehouse_stock', stock('s1', 'w1', 'a', 6), 'delete');
    const places = await read('/inventory/warehouses/products/fan', 'a');
    expect([places.branches[0].shopFloor, places.branches[0].warehouses[0].quantity]).toEqual([10, 0]);
    expect((await read('/inventory/warehouses/w1/products', 'a')).items).toEqual([]);
  });
  it('lists and searches a warehouse, with the branch total', async () => {
    const found = await read('/inventory/warehouses/w1/products?search=fan&page=1&pageSize=25', 'a');
    expect(found.items).toEqual([{ productId: 'fan', name: 'Desk fan', model: 'F1', sku: 'FAN', barcode: '1', quantity: 6, branchTotal: 10 }]);
    expect((await read('/inventory/warehouses/w1/products?search=zzz', 'a')).total).toBe(0);
  });
  it('searches with Arabic spelling differences and words in any order', async () => {
    await change('product', { id: 'fan', name: 'مروحة أرضية', model: 'F1', sku: 'FAN', barcode: '1', trackStock: true, stockQuantity: 10, branchQuantities: [{ branchId: 'a', quantity: 10 }] });
    for (const search of ['مروحه', 'ارضيه مروحه', 'fan', 'F1 مروحة'])
      expect((await read(`/inventory/warehouses/w1/products?search=${encodeURIComponent(search)}`, 'a')).total).toBe(1);
  });
  it('lists moves newest first with the shop floor named', async () => {
    const move = (id: string, createdAt: string, from: string | null, to: string | null) => ({ id, branchId: 'a', productId: 'fan', name: 'Desk fan', quantity: 1,
      fromWarehouseId: from, toWarehouseId: to, fromName: from && 'Back store', toName: to && 'Back store', createdByName: 'Sara', createdAt });
    await change('warehouse_move', move('m1', '2026-12-01T00:00:00.000Z', null, 'w1'));
    await change('warehouse_move', move('m2', '2026-12-02T00:00:00.000Z', 'w1', null));
    const page = await read('/inventory/warehouses/moves?warehouseId=w1&pageSize=25', 'a');
    expect(page.items.map((row: any) => [row.id, row.from, row.to, row.productName, row.byName])).toEqual([
      ['m2', 'Back store', 'Shop floor', 'Desk fan', 'Sara'], ['m1', 'Shop floor', 'Back store', 'Desk fan', 'Sara']]);
  });
  it('says so for a product the phone does not have', async () => {
    await expect(read('/inventory/warehouses/products/none', 'a')).rejects.toThrow(/Sync and try again/);
  });
});
