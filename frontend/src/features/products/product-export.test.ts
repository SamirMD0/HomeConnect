import { describe, expect, it, vi } from 'vitest';
import { toCsv } from '../../components/ui/list-export';
import { productsApi } from './api/products.api';
import { exportProducts, productExportColumns } from './utils/product-export';
import type { Product } from './types/product.types';

const downloaded = vi.hoisted(() => ({ name: '', csv: '' }));
vi.mock('../../components/ui/list-export', async (original) => ({
  ...await original<typeof import('../../components/ui/list-export')>(),
  downloadCsv: (name: string, csv: string) => Object.assign(downloaded, { name, csv }),
}));

const product = {
  id: 'p1', sku: 'HC-000001', name: 'Fan', model: '00520', brand: 'General', barcode: '0890164312345',
  price: '450.00', netPrice: '400.00', priceCurrency: 'USD', isActive: true, trackStock: true, stockQuantity: 4,
  stockStatus: 'IN_STOCK',
  stock: { total: 4, unassigned: 1, inTransit: 0, branches: [
    { branchId: 'main', name: 'Main', quantity: 3, openedAt: '2026-01-01T00:00:00.000Z' },
    { branchId: 'barja', name: 'Barja Showroom', quantity: 0, openedAt: null },
  ] },
  pricing: { pricingAvailable: true, cashPrice: '410.00', installmentPrice: '453.38', costPrice: '290.00' },
} as unknown as Product;

const table = (rows: Product[], canAdmin: boolean) =>
  toCsv(productExportColumns(rows, canAdmin), rows).replace('\uFEFF', '').split('\r\n');

describe('product list export', () => {
  it('keeps codes as text and writes the amounts the list shows', () => {
    const [header, row] = table([product], true);
    expect(header.split(',')).toEqual(['Code', 'Product', 'Model', 'Brand', 'Category', 'Barcode', 'Status', 'Stock status',
      'Total stock', 'Main', 'Barja Showroom', 'No branch', 'In transit', 'Price currency', 'Cash price', 'List price', 'Installment price', 'Cost']);
    for (const code of ['HC-000001', '00520', '0890164312345']) expect(row).toContain(`"=""${code}"""`);
    // The uncounted branch is blank, not zero.
    expect(row).toContain(',In stock,4,3,,1,0,USD,410.00,450.00,453.38,290.00');
  });

  it('gives no cost, and no stock outside a branch, to anyone but an admin', () => {
    const lines = table([product], false);
    expect(lines[0]).not.toMatch(/Cost|No branch|In transit/);
    expect(lines.join('\n')).not.toContain('290.00');
  });

  it('reads every page with the list filters before writing the file', async () => {
    const list = vi.spyOn(productsApi, 'list').mockImplementation(async (filters) => ({
      items: [{ ...product, sku: `HC-${filters?.page}` }],
      pagination: { page: filters?.page ?? 1, pageSize: 100, totalItems: 2, totalPages: 2 },
    }));
    await exportProducts({ brand: 'General', isActive: true, page: 7, pageSize: 10 }, false);
    expect(list.mock.calls.map(([filters]) => filters)).toEqual([
      { brand: 'General', isActive: true, page: 1, pageSize: 100 },
      { brand: 'General', isActive: true, page: 2, pageSize: 100 },
    ]);
    expect(downloaded.name).toMatch(/^products-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(downloaded.csv).toContain('HC-1');
    expect(downloaded.csv).toContain('HC-2');
    list.mockRestore();
  });
});
