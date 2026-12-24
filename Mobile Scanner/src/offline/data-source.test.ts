import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryDb } from './testing/memory-db';
import { applyRecords } from './record-store';
import { CloudDataSource } from './data-source';
import { configureCloudReader, setCloudMode } from './cloud-mode';
import { setSelectedBranch } from '../branches/branch-selection';
import { listProducts, getProduct, getInventory, getCategories } from '../api/catalog-api';
import { getCustomer, getCustomerFinancial, listCustomers } from '../api/customers-api';
import { getSupplier, listBills, getBillImage } from '../api/supplier-lookup-api';
import { getSalesOrder, listSalesOrders } from '../api/sales-orders-api';
import { getReceivablesPage } from '../api/receivables-api';
import { scanLookup } from '../api/products-api';
import { requestJson } from '../api/hc-client';
import { customerFinancialListFixture } from '../api/testing/lookup-fixtures';
import type { LocalDb } from './local-db';
const client = { baseUrl: 'https://relay.example', token: 'cloud-local-session' };
const money = '9007199254740993.25';
const product = { id: 'product', name: 'Desk fan', model: 'F1', sku: 'FAN-001', barcode: '0012345678901', brand: 'Cedar', categoryId: 'child', isActive: true,
  price: money, netPrice: money, priceCurrency: 'USD', stockQuantity: 3, stockStatus: 'IN_STOCK', trackStock: true,
  branchQuantities: [{ branchId: 'a', quantity: 3, openedAt: '2026-01-01' }],
  pricing: { cashPrice: money, cashPriceIncVat: money, monthlyPayment: '450359962737049.66' },
  inventory: { product: { stockQuantity: 3, trackStock: true, stockStatus: 'IN_STOCK', lowStockThreshold: 1 }, onboardingStatus: 'ONBOARDED', recentMovements: [] } };
const financialSummary = { customer: { id: 'customer', name: 'Mira', phone: '12345678' }, summary: { totalOutstanding: money, totalPaid: '1.01', nextDueAmount: '4.99' }, debts: [{ id: 'debt', originalAmount: money, remainingBalance: money }], installmentPlans: [] };
const customer = { id: 'customer', branchId: 'a', name: 'Mira', phone: '12345678', isActive: true, financial: { outstanding: money, overdueAmount: '99.01', tier: 'LATE', tierReason: 'Payment overdue', maxOverdueDays: 12, nextDueDate: '2026-11-01', lastPaymentDate: '2026-10-01' }, financialSummary };
const supplier = { id: 'supplier', branchId: 'a', name: 'Supplier', phone: '99887766', balance: '-100.01', summary: { totalOwed: money, totalPaid: money, totalCredit: '100.01', balance: '-100.01' } };
const order = { id: 'order', branchId: 'a', orderNumber: 'SO-1', customerId: customer.id, orderDate: '2026-11-15', totalAmount: money, items: [] };
const bill = { id: 'bill', branchId: 'a', supplierId: supplier.id, supplierName: supplier.name, note: 'Invoice', capturedAt: '2026-11-16T00:00:00Z', pageCount: 1, pages: [] };
let source: CloudDataSource;
let db: LocalDb;
beforeEach(async () => {
  db = await memoryDb();
  await applyRecords(db, 'records', [
    ['product', product], ['customer', customer], ['supplier', supplier], ['sales_order', order], ['supplier_bill', bill],
    ['category', { id: 'root', name: 'Appliances', parentId: null }], ['category', { id: 'child', name: 'Fans', parentId: 'root' }],
    ['customer', { id: 'secret', branchId: 'b', name: 'Other branch', phone: '12345678', financial: { outstanding: '77.00' } }],
    ['branch', { id: 'a', branchId: 'a', name: 'Main' }],
  ].map(([entity, data]) => ({ entity: entity as string, id: (data as any).id, branchId: (data as any).branchId ?? null, op: 'upsert', data, rev: '1' })));
  source = new CloudDataSource(db, ['a']); setSelectedBranch('a');
  configureCloudReader((url, init) => source.read(url, init)); setCloudMode(true);
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('A cloud screen must never fetch PC data'); }));
});
afterEach(() => { setCloudMode(false); configureCloudReader(null); setSelectedBranch(null); vi.unstubAllGlobals(); });
describe('deposits saved on the phone', () => {
  const deposit = (id: string, extra: object = {}) => ({ kind: 'DEPOSIT', id, branchId: 'a', customer: { id: 'customer', name: 'Mira', phone: '12345678' }, invoice: null, amount: '200.00', left: '200.00', free: '200.00',
    currency: 'USD', date: '2026-12-01', status: 'HELD', imported: false, refund: { USD: '200.00' }, can: {}, ...extra });
  const invoice = { id: 'order', number: 'SO-1', label: 'Fridge', currency: 'USD', balance: '300.00', status: 'CONFIRMED' };
  const send = (data: any) => applyRecords(db, 'records', [{ entity: 'customer', id: data.id, branchId: data.branchId, rev: '2', op: 'upsert', data }]);
  const list = (query: string) => source.read(`https://relay.example/api/v1/treasury/deposits?${query}`);
  const ids = async (query: string) => (await list(query)).items.map((item: { id: string }) => item.id);
  beforeEach(async () => {
    await send({ ...customer, deposits: { invoices: [invoice], rows: [
      deposit('lbp', { currency: 'LBP', amount: '900000', refund: { LBP: '900000' }, date: '2026-12-20' }),
      deposit('used', { status: 'USED', amount: '50.00', refund: {}, date: '2026-12-10', invoice: { orderId: 'order', number: 'SO-1', label: 'Fridge', delivered: true } }),
      deposit('usd'), deposit('unrecorded', { status: 'REFUND_NOT_RECORDED', kind: 'OLD_PREPAID', refund: { USD: '70.00' }, date: '2026-11-01' }), deposit('void', { status: 'VOIDED', refund: {}, date: '2026-10-01' })] } });
    await send({ id: 'secret', branchId: 'b', name: 'Other branch', phone: '12345678', deposits: { rows: [deposit('other', { branchId: 'b' })], invoices: [] } });
  });
  it('lists held deposits, newest first, with the total held', async () => {
    const page = await list('status=HELD&page=1&pageSize=25');
    expect(page.items.map((item: { id: string }) => item.id)).toEqual(['lbp', 'usd', 'unrecorded']);
    expect(page.summary).toEqual({ held: { USD: '200.00', LBP: '900000' }, count: 2 });
    expect(page.pagination).toEqual({ page: 1, pageSize: 25, total: 3, totalPages: 1 });
  });
  it('filters like the PC and pages', async () => {
    expect([await ids('status=USED'), await ids('status=REFUNDED'), await ids('status=ALL')]).toEqual([['used'], ['void'], ['lbp', 'used', 'usd', 'unrecorded', 'void']]);
    expect(await ids('status=ALL&page=2&pageSize=2')).toEqual(['usd', 'unrecorded']);
  });
  it('finds a deposit by customer, phone, invoice or item', async () => {
    for (const search of ['mira', '12345678']) expect(await ids(`status=ALL&search=${search}`)).toHaveLength(5);
    for (const search of ['SO-1', 'fridge']) expect(await ids(`status=ALL&search=${search}`)).toEqual(['used']);
    expect(await ids('status=ALL&search=zzz')).toEqual([]);
  });
  it('reads one customer and their undelivered invoices', async () => {
    expect(await ids('status=ALL&customerId=customer')).toHaveLength(5);
    expect(await ids('status=ALL&customerId=nobody')).toEqual([]);
    expect(await source.read('https://relay.example/api/v1/treasury/deposits/invoices?customerId=customer')).toEqual([invoice]);
  });
  it('reads as empty when an older PC sent no deposits', async () => {
    await send(customer);
    const page = await list('status=HELD');
    expect([page.items, page.summary]).toEqual([[], { held: { USD: '0.00', LBP: '0' }, count: 0 }]);
    expect(await source.read('https://relay.example/api/v1/treasury/deposits/invoices?customerId=customer')).toEqual([]);
  });
});
describe('existing screen APIs backed by phone SQLite', () => {
  it('new phone reads legacy product list, search, scan and sale lookup without branch quantities', async () => {
    const { branchQuantities, ...legacy } = product;
    await applyRecords(db, 'records', [{ entity: 'product', id: product.id, rev: '2', branchId: null, op: 'upsert', data: legacy }]);
    expect((await listProducts(client, { search: 'Desk' })).items[0]!.stockQuantity).toBe(3);
    expect((await getProduct(client, product.id)).stockQuantity).toBe(3);
    expect((await getInventory(client, product.id)).product.stockQuantity).toBe(3);
    expect((await scanLookup(client, product.sku)).status).toBe('FOUND');
  });
  it('reuses the LAN customer balance fixture without changing its projection', async () => {
    const data = { ...customerFinancialListFixture, branchId: 'a', name: 'LAN fixture', phone: '999999' };
    await applyRecords(db, 'records', [{ entity: 'customer', id: data.id, branchId: 'a', rev: '2', op: 'upsert', data }]);
    expect((await listCustomers(client, 'LAN fixture')).items).toEqual([data]);
  });
  it('returns product list/detail/inventory shapes with exact PC prices and search/filter behavior', async () => {
    expect((await listProducts(client, { search: '001234', categoryId: 'root' })).items).toEqual([product]);
    expect(await getProduct(client, 'product')).toEqual(product);
    expect(await getInventory(client, 'product')).toEqual(product.inventory);
    expect((await getCategories(client)).map(item => item.id)).toEqual(['root', 'child']);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('finds a product by model number in any case, and counts brands in SQL over the same scope', async () => {
    expect((await listProducts(client, { search: 'f1' })).items.map(item => item.id)).toEqual(['product']);
    expect((await listProducts(client, { search: 'F2' })).items).toHaveLength(0);
    await applyRecords(db, 'records', [
      { entity: 'product', id: 'p2', rev: '2', branchId: null, op: 'upsert', data: { ...product, id: 'p2', sku: 'FAN-009', brand: 'Cedar' } },
      { entity: 'product', id: 'p3', rev: '2', branchId: 'b', op: 'upsert', data: { ...product, id: 'p3', sku: 'FAN-010', brand: 'Other branch brand' } },
      { entity: 'product', id: 'p4', rev: '2', branchId: null, op: 'upsert', data: { ...product, id: 'p4', sku: 'FAN-011', brand: '' } },
    ]);
    expect(await source.read('https://relay.example/api/v1/products/brands')).toEqual({ brands: [{ canonical: 'Cedar', productCount: 2 }] });
    expect(await source.read('https://relay.example/api/v1/categories/product-counts')).toEqual({ counts: { child: 3 }, uncategorized: 0 });
    await applyRecords(db, 'records', [{ entity: 'product', id: 'p5', rev: '2', branchId: null, op: 'upsert', data: { ...product, id: 'p5', sku: 'FAN-012', categoryId: null } }]);
    expect((await listProducts(client, { categoryId: 'uncategorized' })).items.map(item => item.id)).toEqual(['p5']);
    expect((await source.read('https://relay.example/api/v1/categories/product-counts')).uncategorized).toBe(1);
  });
  it('filters the cloud copy to products the PC flagged as cost missing', async () => {
    await applyRecords(db, 'records', [{ entity: 'product', id: 'nocost', rev: '2', branchId: null, op: 'upsert', data: { ...product, id: 'nocost', sku: 'FAN-002', costMissing: true } }]);
    expect((await listProducts(client, { costMissing: true })).items.map(item => item.id)).toEqual(['nocost']);
    expect((await listProducts(client, {})).items).toHaveLength(2);
  });
  it('matches barcodes before SKU, keeps leading zeros, and returns the scanner shape', async () => {
    expect(await scanLookup(client, '\t0012345678901\r\n')).toEqual({ status: 'FOUND', matchedBy: 'BARCODE', normalizedCode: '0012345678901',
      product: { id: product.id, name: product.name, model: product.model, sku: product.sku, barcode: product.barcode, brand: product.brand, isActive: product.isActive } });
    expect((await scanLookup(client, 'fan-001')).matchedBy).toBe('SKU');
    expect((await scanLookup(client, 'nope')).status).toBe('NOT_FOUND');
  });
  it('passes through customer financial summary and supplier balances without arithmetic', async () => {
    expect(await getCustomer(client, 'customer')).toEqual(customer);
    expect(await getCustomerFinancial(client, 'customer')).toEqual(financialSummary);
    expect(await getSupplier(client, 'supplier')).toEqual(supplier);
    const list = await listCustomers(client, '1234'); expect(list.items).toEqual([customer]);
    const receivables = await getReceivablesPage(client, { tiers: ['LATE'] }, 1);
    expect(receivables.summary).toBeNull();
    expect(receivables.items[0]).toMatchObject({ outstanding: money, overdueAmount: '99.01', tier: 'LATE' });
  });
  it('finds customers by Arabic name whatever the hamza, teh marbuta or tashkeel, and by phone digits (M10)', async () => {
    await applyRecords(db, 'records', [{ entity: 'customer', id: 'arabic', branchId: 'a', op: 'upsert', rev: '1',
      data: { id: 'arabic', branchId: 'a', name: 'أحمد فاطمة', phone: '03 456 789', isActive: true } }]);
    for (const search of ['احمد', 'إحمد', 'فاطمه', 'أَحْمَد', '03456789', '456 789'])
      expect((await listCustomers(client, search)).items.map((item) => item.id)).toEqual(['arabic']);
    expect((await listCustomers(client, 'Mira')).items.map((item) => item.id)).toEqual(['customer']);
    expect((await listCustomers(client, 'Other branch')).items).toEqual([]);
  });
  it('enforces branch visibility for details even when their JSON ID matches', async () => {
    await expect(getCustomer(client, 'secret')).rejects.toThrow('not in your phone data');
    await expect(source.read('https://relay.example/api/v1/customers', { headers: { 'X-Branch-Scope': 'b' } })).rejects.toThrow('not paired');
  });
  it('returns order and bill metadata unchanged and never downloads bill photos', async () => {
    expect(await getSalesOrder(client, 'order')).toEqual(order);
    expect((await listSalesOrders(client, { dateFrom: '2026-11-01' })).items).toEqual([order]);
    expect(await listBills(client, 'supplier')).toEqual([bill]);
    await expect(getBillImage(client, bill as any)).rejects.toThrow('Photo available on the shop Wi-Fi');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects direct write calls before any network or database mutation', async () => {
    await expect(requestJson('https://relay.example/api/v1/sales-orders', { method: 'POST', body: '{}' })).rejects.toThrow('Coming soon over the cloud');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('preserves the existing HTTP path and response when LAN mode is selected', async () => {
    setCloudMode(false);
    vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify({ success: true, data: customer })));
    expect(await getCustomer({ baseUrl: 'http://pc:3011', token: 'lan-access' }, 'customer')).toEqual(customer);
    expect(fetch).toHaveBeenCalledWith('http://pc:3011/api/v1/customers/customer', expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer lan-access' }) }));
  });
});

it('uses the selected branch without mutating the cached master total', async () => {
  const record = { ...product, stockQuantity: 14, branchQuantities: [{ branchId: 'a', quantity: 1, openedAt: '2026-01-01' }, { branchId: 'b', quantity: 13, openedAt: null }] };
  await applyRecords(db, 'records', [{ entity: 'product', id: product.id, branchId: null, rev: '3', op: 'upsert', data: record }]);
  const both = new CloudDataSource(db, ['a', 'b'], 'ADMIN');
  expect((await both.read('https://relay.example/api/v1/products/product', { headers: { 'X-Branch-Scope': 'a' } })).stockQuantity).toBe(1);
  const other = await both.read('https://relay.example/api/v1/products/product', { headers: { 'X-Branch-Scope': 'b' } });
  expect(other.stockQuantity).toBe(13); expect(other.inventory.onboardingStatus).toBe('PENDING_ONBOARDING');
  expect((await both.read('https://relay.example/api/v1/products/product')).stockQuantity).toBe(14);
  const restricted = await source.read('https://relay.example/api/v1/products/product');
  expect(restricted.stockQuantity).toBe(1); expect(restricted.branchQuantities).toHaveLength(1);
});
