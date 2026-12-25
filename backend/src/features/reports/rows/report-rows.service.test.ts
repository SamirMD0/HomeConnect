import { StockMovementType } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { repository, metrics, debts, receivables, suppliers } = vi.hoisted(() => ({
  repository: {
    newCustomers: vi.fn(), customerPayments: vi.fn(), supplierTransactions: vi.fn(),
    supplierReceivings: vi.fn(), salesOrders: vi.fn(), unpaidSalesOrders: vi.fn(),
    stockMovements: vi.fn(), receivingReconciliation: vi.fn(), openDebtsAsOf: vi.fn(),
    paymentsThrough: vi.fn(), receivedProducts: vi.fn(), soldQuantityByProduct: vi.fn(),
    receivedQuantityTotal: vi.fn(), customerFinancialIntegrity: vi.fn(),
    supplierFinancialIntegrity: vi.fn(), productCostChanges: vi.fn(),
    productCategories: vi.fn(), customersPaidSince: vi.fn(), depositsHandedBack: vi.fn().mockResolvedValue([]),
  },
  metrics: { get: vi.fn() },
  debts: { getDebtReportForRange: vi.fn(), getFinancialActivityForRange: vi.fn() },
  receivables: { computeReceivableProjections: vi.fn() },
  suppliers: { balances: vi.fn() },
}));

vi.mock('./report-rows.repository', () => ({ ReportRowsRepository: repository }));
vi.mock('../metrics/reports-metrics.service', () => ({ ReportsMetricsService: metrics }));
vi.mock('../monthly-debts/monthly-debts.service', () => ({ MonthlyDebtsService: debts }));
vi.mock('../../financial/receivables/receivables.service', () => ({ ReceivablesService: receivables }));
vi.mock('../../suppliers/suppliers/suppliers.repository', () => ({ SuppliersRepository: suppliers }));

import { ReportRowsService } from './report-rows.service';

const options = { businessDate: '2026-08-17', generatedAt: new Date('2026-08-17T09:00:00.000Z') };

describe('ReportRowsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.values(repository).forEach((mock) => mock.mockResolvedValue([]));
    metrics.get.mockResolvedValue({ sales: { orderCount: 0, totalAmount: '0.00', paidAmount: '0.00', unpaidAmount: '0.00', averageOrderValue: '0.00' } });
    receivables.computeReceivableProjections.mockResolvedValue(new Map());
    suppliers.balances.mockResolvedValue(new Map());
  });

  it('adds current English category paths without dropping uncategorized inventory or changing totals', async () => {
    repository.stockMovements.mockResolvedValue([
      { id: 'm1', productId: 'p1', product: { id: 'p1', name: 'Cooker', sku: 'SKU1' }, createdAt: new Date('2026-08-03'), movementType: 'SALE_FULFILLMENT', quantityChange: -1 },
      { id: 'm2', productId: 'p2', product: { id: 'p2', name: 'Fan', sku: 'SKU2' }, createdAt: new Date('2026-08-04'), movementType: 'SALE_FULFILLMENT', quantityChange: -2 },
    ]);
    repository.productCategories.mockResolvedValue([{ id: 'p1', categoryId: 'leaf', category: { name: 'Cookers', parent: { name: 'Kitchen', parent: { name: 'Home Appliances' } } } }, { id: 'p2', categoryId: null, category: null }]);
    const report = await ReportRowsService.get('inventory-movements', { period: 'thisMonth' }, options, phase3cScope);
    expect(report.data.rows).toHaveLength(2);
    expect(report.data.rows[0]).toMatchObject({ categoryId: 'leaf', categoryPath: 'Home Appliances → Kitchen → Cookers' });
    expect(report.data.rows[1]).toMatchObject({ categoryId: null, categoryPath: null });
    expect(report.data.summary).toMatchObject({ count: 2, movementsByType: { SALE_FULFILLMENT: { count: 2, quantityChange: -3 } } });
    const csv = await ReportRowsService.exportCsv('inventory-movements', { period: 'thisMonth' }, options, phase3cScope);
    expect(csv.csv).toContain('Category (current catalogue)'); expect(csv.csv).toContain('Home Appliances → Kitchen → Cookers'); expect(csv.csv).toContain('Uncategorized');
  });

  it('serializes customer payments and keeps the backend authoritative for totals', async () => {
    repository.customerPayments.mockResolvedValue([
      { id: 'p1', totalAmount: new Decimal('123.45'), paymentDate: new Date('2026-08-03T00:00:00Z'), paymentMethod: 'CASH', reference: 'R1', notes: null, customer: { id: 'c1', name: 'Ali', phone: '1' }, createdBy: { fullName: 'Admin', username: 'admin' } },
      { id: 'p2', totalAmount: new Decimal('10.00'), paymentDate: new Date('2026-08-04T00:00:00Z'), paymentMethod: 'CARD', reference: null, notes: null, customer: { id: 'c2', name: 'Maya', phone: '2' }, createdBy: { fullName: 'Admin', username: 'admin' } },
    ]);

    const report = await ReportRowsService.get('customers-payments', { period: 'thisMonth' }, options, phase3cScope);

    expect(report.meta.to).toBe('2026-08-17');
    expect(report.data.summary).toEqual({ count: 2, totalAmount: '133.45' });
    expect(report.data.rows[0]).toMatchObject({ amount: '123.45', paymentDate: '2026-08-03' });
  });

  it('reuses the point-in-time customer debt service for an exact custom range', async () => {
    debts.getDebtReportForRange.mockResolvedValue({ summary: { totalOutstanding: '90.00' }, rows: [{ customer: { name: 'Ali' }, totalOutstanding: '90.00' }] });

    const report = await ReportRowsService.get('customers-debts', { period: 'custom', from: '2026-07-10', to: '2026-07-20' }, options, phase3cScope);

    expect(debts.getDebtReportForRange).toHaveBeenCalledWith(expect.objectContaining({ month: '2026-07', limit: 10000 }), '2026-07-10', '2026-07-20', phase3cScope);
    expect(report.data.summary).toEqual({ totalOutstanding: '90.00' });
  });

  it('keeps supplier receiving separate from supplier money transactions', async () => {
    repository.supplierTransactions.mockResolvedValue([
      { baseAmount: new Decimal('500.00'),  id: 't1', type: 'SUPPLIER_DEBT', direction: 'INCREASE_OWED', amount: new Decimal('500.00'), transactionDate: new Date('2026-08-02T00:00:00Z'), description: 'Invoice', reference: null, receiptNumber: '1', supplierReceivingId: null, supplier: { id: 's1', name: 'Supplier', companyName: null } },
      { baseAmount: new Decimal('120.00'),  id: 't2', type: 'SUPPLIER_PAYMENT', direction: 'DECREASE_OWED', amount: new Decimal('120.00'), transactionDate: new Date('2026-08-03T00:00:00Z'), description: 'Paid', reference: null, receiptNumber: null, supplierReceivingId: null, supplier: { id: 's1', name: 'Supplier', companyName: null } },
    ]);

    const report = await ReportRowsService.get('suppliers-debts', { period: 'thisMonth' }, options, phase3cScope);

    expect(report.data.summary).toEqual({ count: 2, increased: '500.00', decreased: '120.00', netChange: '380.00' });
    expect(repository.supplierReceivings).not.toHaveBeenCalled();
  });

  it('uses CP-R3 sales metrics instead of summing row values', async () => {
    repository.salesOrders.mockResolvedValue([]);
    metrics.get.mockResolvedValue({ sales: { orderCount: 7, totalAmount: '999.99', paidAmount: '600.00', unpaidAmount: '399.99', averageOrderValue: '142.86' } });

    const report = await ReportRowsService.get('sales-orders', { period: 'lastMonth' }, options, phase3cScope);

    expect(report.data.summary).toEqual(expect.objectContaining({ totalAmount: '999.99', orderCount: 7 }));
    expect(metrics.get).toHaveBeenCalledWith(expect.objectContaining({ preset: 'lastMonth' }), phase3cScope);
  });

  it('flags a receiving item whose PURCHASE_RECEIPT relation is inconsistent', async () => {
    repository.receivingReconciliation.mockResolvedValue([receivingRecord({ quantityChange: 4 })]);

    const report = await ReportRowsService.get('inventory-reconciliation', { period: 'thisMonth' }, options, phase3cScope);

    expect(report.data.summary).toEqual({ count: 1, ok: 0, mismatches: 1 });
    expect(report.data.rows[0]).toMatchObject({ status: 'MISMATCH' });
    expect((report.data.rows[0] as { issues: string[] }).issues).toContain('Original movement quantity does not match receiving item');
  });

  it('accepts matching posted receiving movement relations', async () => {
    repository.receivingReconciliation.mockResolvedValue([receivingRecord({ quantityChange: 5 })]);

    const report = await ReportRowsService.get('inventory-reconciliation', { period: 'thisMonth' }, options, phase3cScope);

    expect(report.data.summary).toEqual({ count: 1, ok: 1, mismatches: 0 });
    expect(report.data.rows[0]).toMatchObject({ status: 'OK', issues: [] });
  });

  it('requires a matching reversal movement for every voided receiving item', async () => {
    const record = receivingRecord({ quantityChange: 5 });
    record.status = 'VOIDED';
    record.items[0].status = 'REVERSED';
    record.items[0].reversalStockMovement = {
      id: 'm2', productId: 'p1', movementType: StockMovementType.PURCHASE_RECEIPT_REVERSAL,
      quantityChange: -5, referenceType: 'SUPPLIER_RECEIVING_ITEM', referenceId: 'i1',
    };
    repository.receivingReconciliation.mockResolvedValue([record]);

    const report = await ReportRowsService.get('inventory-reconciliation', { period: 'thisMonth' }, options, phase3cScope);

    expect(report.data.summary).toEqual({ count: 1, ok: 1, mismatches: 0 });
  });

  it('reports a clean customer financial fixture when the screen agrees with the independent calculation', async () => {
    repository.customerFinancialIntegrity.mockResolvedValue([{
      customerId: 'c1', customerName: 'Ali', customerPhone: '70',
      obligationTotal: '150.00', allocationTotal: '40.00', obligationCount: 2, allocationCount: 1,
    }]);
    receivables.computeReceivableProjections.mockResolvedValue(new Map([['c1', { outstanding: '110.00' }]]));

    const report = await ReportRowsService.get('customers-financial-integrity', { period: 'thisMonth' }, options, phase3cScope);

    expect(report.data.summary).toEqual({ count: 1, ok: 1, mismatches: 0, reportedTotal: '110.00', independentTotal: '110.00', difference: '0.00' });
    expect(report.data.rows[0]).toMatchObject({ status: 'OK', independentOutstanding: '110.00', issues: [] });
  });

  it('detects a deliberately corrupted customer balance fixture', async () => {
    repository.customerFinancialIntegrity.mockResolvedValue([{
      customerId: 'c1', customerName: 'Ali', customerPhone: '70',
      obligationTotal: '150.00', allocationTotal: '40.00', obligationCount: 2, allocationCount: 1,
    }]);
    receivables.computeReceivableProjections.mockResolvedValue(new Map([['c1', { outstanding: '109.00' }]]));

    const report = await ReportRowsService.get('customers-financial-integrity', { period: 'thisMonth' }, options, phase3cScope);

    expect(report.data.summary).toMatchObject({ ok: 0, mismatches: 1, difference: '-1.00' });
    expect(report.data.rows[0]).toMatchObject({ status: 'MISMATCH', reportedOutstanding: '109.00', independentOutstanding: '110.00' });
    expect((report.data.rows[0] as { issues: string[] }).issues).toContain('Reported outstanding does not match obligations minus allocations');
  });

  it('reports a clean supplier financial fixture when both direction sums agree', async () => {
    repository.supplierFinancialIntegrity.mockResolvedValue([{
      supplierId: 's1', supplierName: 'Supplier', supplierPhone: '71',
      increaseTotal: '500.00', decreaseTotal: '120.00', transactionCount: 2,
    }]);
    suppliers.balances.mockResolvedValue(new Map([['s1', { increase: '500.00', decrease: '120.00' }]]));

    const report = await ReportRowsService.get('suppliers-financial-integrity', { period: 'thisMonth' }, options, phase3cScope);

    expect(report.data.summary).toEqual({ count: 1, ok: 1, mismatches: 0, reportedTotal: '380.00', independentTotal: '380.00', difference: '0.00' });
    expect(report.data.rows[0]).toMatchObject({ status: 'OK', independentBalance: '380.00', issues: [] });
  });

  it('reports audited product cost changes with percentage and purchase source', async () => {
    repository.productCostChanges.mockResolvedValue([{
      auditId: 'a1', changedAt: new Date('2026-08-15T10:00:00.000Z'),
      productId: 'p1', productName: 'AC', productSku: 'HC-1',
      oldCost: '100.00', newCost: '120.00', costSource: 'SUPPLIER_PURCHASE',
      oldSellingPrice: '130.00', newSellingPrice: '156.00', sellingPriceSource: 'PRESET',
      sellingPriceChanged: true, priceCurrency: 'USD',
      supplierTransactionId: 't1', supplierReceivingId: 'r1', receiptNumber: 'INV-1',
      changedByName: 'Owner', changedByUsername: 'owner', reason: 'Supplier purchase',
    }]);

    const report = await ReportRowsService.get('products-cost-changes', { period: 'thisMonth' }, options, phase3cScope);
    const selected = await ReportRowsService.get('products-cost-changes', { period: 'thisMonth' }, options, { mode: 'single', branchIds: [phase3cScope.branchIds[0]] });
    expect(selected.data).toEqual(report.data);
    expect(selected.data).toMatchObject({ inventoryScope: 'all-branches' });

    expect(report.data.summary).toEqual({ count: 1, increases: 1, decreases: 0, fromPurchases: 1 });
    expect(report.data.rows[0]).toMatchObject({
      oldCost: '100.00', newCost: '120.00', percentageChange: '20.00',
      oldSellingPrice: '130.00', newSellingPrice: '156.00', sellingPriceSource: 'PRESET',
      sellingPriceChanged: true, priceCurrency: 'USD', source: 'SUPPLIER_PURCHASE', receiptNumber: 'INV-1',
    });
  });

  it('treats a supplier with no transactions as a clean zero balance', async () => {
    repository.supplierFinancialIntegrity.mockResolvedValue([{
      supplierId: 's1', supplierName: 'Supplier', supplierPhone: null,
      increaseTotal: '0.00', decreaseTotal: '0.00', transactionCount: 0,
    }]);
    suppliers.balances.mockResolvedValue(new Map());

    const report = await ReportRowsService.get('suppliers-financial-integrity', { period: 'thisMonth' }, undefined, phase3cScope);

    expect(report.data.summary).toMatchObject({ count: 1, ok: 1, mismatches: 0 });
    expect(report.data.rows[0]).toMatchObject({ status: 'OK', reportedBalance: '0.00', independentBalance: '0.00', issues: [] });
  });

  it('detects a deliberately corrupted supplier balance fixture', async () => {
    repository.supplierFinancialIntegrity.mockResolvedValue([{
      supplierId: 's1', supplierName: 'Supplier', supplierPhone: '71',
      increaseTotal: '500.00', decreaseTotal: '120.00', transactionCount: 2,
    }]);
    suppliers.balances.mockResolvedValue(new Map([['s1', { increase: '500.00', decrease: '121.00' }]]));

    const report = await ReportRowsService.get('suppliers-financial-integrity', { period: 'thisMonth' }, options, phase3cScope);

    expect(report.data.summary).toMatchObject({ ok: 0, mismatches: 1, difference: '-1.00' });
    expect(report.data.rows[0]).toMatchObject({ status: 'MISMATCH', reportedBalance: '379.00', independentBalance: '380.00' });
    expect((report.data.rows[0] as { issues: string[] }).issues).toContain('Reported balance does not match active increases minus active decreases');
  });

  it('exports Arabic and quoted values through the shared BOM CSV builder', async () => {
    repository.newCustomers.mockResolvedValue([{ id: 'c1', name: 'علي, "الحداد"', phone: '1', isActive: true, createdAt: new Date('2026-08-02T10:00:00Z') }]);

    const result = await ReportRowsService.exportCsv('customers-new', { period: 'thisMonth' }, options, phase3cScope);

    expect(result.csv.startsWith('\uFEFF')).toBe(true);
    expect(result.csv).toContain('"علي, ""الحداد"""');
    expect(result.filename).toBe('customers-new-2026-08-01-to-2026-08-17.csv');
  });
});

describe('ReportRowsService monthly collection reports', () => {
  const query = { period: 'custom' as const, from: '2026-07-01', to: '2026-07-31' };
  beforeEach(() => {
    vi.clearAllMocks();
    repository.customersPaidSince.mockResolvedValue(['c0', 'c1', 'c5']);
    const customers = ['Full', 'Partial', 'Nothing', 'Return only', 'Previous only', 'Aaron'].map((name, i) => ({ id: `c${i}`, name, phone: `${i}` }));
    const closing = ['0.00', '75.20', '100.10', '0.00', '100.10', '75.20'];
    debts.getDebtReportForRange.mockImplementation(async (_query, _from, to) => ({ summary: {}, rows: customers.map((customer, i) => ({
      customer, branchId: 'b1', branchName: 'Main', totalOutstanding: to === '2026-06-30' ? '100.10' : closing[i],
      lastPaymentDate: i === 2 || i === 3 ? null : i === 4 ? '2026-06-15' : '2026-07-12', activeDebtCount: 1, activePlanCount: 0,
    })) }));
    debts.getFinancialActivityForRange.mockResolvedValue({ items: [
      { customer: customers[0], type: 'PAYMENT_RECEIVED', amount: '100.10' },
      { customer: customers[1], type: 'PAYMENT_RECEIVED', amount: '24.90' },
      { customer: customers[5], type: 'PAYMENT_RECEIVED', amount: '24.90' },
      { customer: customers[3], type: 'SALES_RETURN', amount: '-100.10' },
    ] });
  });
  it.each(['customers-paid', 'customers-not-paid'] as const)('%s returns slim monthly rows, exact sums and CSV', async slice => {
    const report = await ReportRowsService.get(slice, query, options, phase3cScope);
    const rows = report.data.rows as Array<Record<string, any>>;
    expect(rows.map(row => row.customer.name)).toEqual(slice === 'customers-paid' ? ['Aaron', 'Partial', 'Full'] : ['Nothing', 'Previous only']);
    for (const row of rows) {
      expect(new Decimal(row.paid).plus(row.remaining).toFixed(2)).toBe(row.total);
      expect(row).toMatchObject({ branchId: 'b1', branchName: 'Main' });
      expect(row).toHaveProperty('lastPaymentDate');
      expect('status' in row).toBe(slice === 'customers-paid');
      // Legacy movement fields stay for phones on the old bundle (OTA on hold).
      expect(row.paidInPeriod).toBe(row.paid);
      expect(Decimal.max(new Decimal(row.closingBalance), 0).toFixed(2)).toBe(row.remaining);
      expect(row).toMatchObject({ openingBalance: '100.10', newDebt: '0.00', unpaidDebtCount: 1 });
      expect(Array.isArray(row.riskLabels)).toBe(true);
    }
    if (slice === 'customers-paid') {
      expect(rows.map(row => row.status)).toEqual(['PARTLY_PAID', 'PARTLY_PAID', 'PAID_IN_FULL']);
      expect(rows.map(row => row.paymentCount)).toEqual([1, 1, 1]);
      expect(report.data.summary).toMatchObject({ count: 3, total: '300.30', paid: '149.90', remaining: '150.40',
        openingBalance: '300.30', paidInPeriod: '149.90', closingBalance: '150.40', paymentCount: 3 });
    } else {
      expect(rows.map(row => row.lastPaymentDate)).toEqual([null, '2026-06-15']);
      expect(rows.map(row => row.paymentCount)).toEqual([0, 0]);
      expect(report.data.summary).toMatchObject({ count: 2, remaining: '200.20',
        openingBalance: '200.20', paidInPeriod: '0.00', closingBalance: '200.20' });
      expect(report.data.summary).toHaveProperty('withOldBalance');
      expect(report.data.summary).not.toHaveProperty('total');
    }
    const csv = await ReportRowsService.exportCsv(slice, query, options, phase3cScope);
    expect(csv.csv.replace('\uFEFF', '').split('\r\n')[0]).toBe(slice === 'customers-paid' ? 'Branch,Customer,Phone,Total,Paid,Remaining,Last payment,Status' : 'Branch,Customer,Phone,Remaining,Last payment');
    expect(csv.csv).toContain(slice === 'customers-paid' ? 'Main,Full,0,100.10,100.10,0.00,2026-07-12,Paid in full' : 'Main,Nothing,2,100.10,Never');
    expect(debts.getFinancialActivityForRange).toHaveBeenCalledWith(expect.anything(), '2026-07-01', '2026-07-31', phase3cScope);
    expect(debts.getDebtReportForRange).toHaveBeenCalledWith(expect.anything(), '2026-06-30', '2026-06-30', phase3cScope);
  });
});

describe('ReportRowsService customers who did not pay', () => {
  const july = { period: 'custom' as const, from: '2026-07-01', to: '2026-07-31' };
  const people = {
    old: { id: 'old', name: 'Owes since June', phone: '1' },
    added: { id: 'added', name: 'Added in July', phone: '2' },
    paidLater: { id: 'paidLater', name: 'Paid in August', phone: '3' },
    settled: { id: 'settled', name: 'Owes nothing today', phone: '4' },
  };
  const balances: Record<string, Partial<Record<keyof typeof people, string>>> = {
    '2026-06-30': { old: '100.00', paidLater: '50.00', settled: '30.00' },
    '2026-07-31': { old: '100.00', added: '70.00', paidLater: '50.00', settled: '30.00' },
    '2026-08-17': { old: '100.00', added: '70.00', paidLater: '20.00' },
  };
  const names = async (query: typeof july) =>
    ((await ReportRowsService.get('customers-not-paid', query, options, phase3cScope)).data.rows as Array<{ customer: { name: string } }>)
      .map(row => row.customer.name);
  beforeEach(() => {
    vi.clearAllMocks();
    repository.customersPaidSince.mockResolvedValue(['paidLater']);
    debts.getFinancialActivityForRange.mockResolvedValue({ items: [] });
    debts.getDebtReportForRange.mockImplementation(async (_query, _from, to: string) => ({ summary: {}, rows:
      Object.entries(balances[to] ?? balances['2026-08-17']).map(([id, totalOutstanding]) => ({
        customer: people[id as keyof typeof people], branchId: 'b1', branchName: 'Main', totalOutstanding,
        lastPaymentDate: null, activeDebtCount: 1, activePlanCount: 0 })) }));
  });

  it('leaves out anyone added that month, anyone who paid since, and anyone who owes nothing today', async () => {
    expect(await names(july)).toEqual(['Owes since June']);
    expect(repository.customersPaidSince).toHaveBeenCalledWith('2026-07-01', phase3cScope);
  });

  it('shows a customer added last month once the next month starts', async () => {
    repository.customersPaidSince.mockResolvedValue([]);
    expect(await names({ period: 'custom', from: '2026-08-01', to: '2026-08-31' })).toContain('Added in July');
  });
});

describe('ReportRowsService products bought', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.values(repository).forEach((mock) => mock.mockResolvedValue([]));
    repository.soldQuantityByProduct.mockResolvedValue(new Map([['p1', 3]]));
    repository.receivedProducts.mockResolvedValue([
      receivedItem({ id: 'i1', productId: 'p1', quantity: 10 }),
      receivedItem({ id: 'i2', productId: 'p2', quantity: 4, status: 'REVERSED' }),
    ]);
  });

  it('reports received quantities and never claims a purchase value', async () => {
    const report = await ReportRowsService.get('products-bought', { period: 'thisMonth' }, options, phase3cScope);
    const summary = report.data.summary as Record<string, unknown>;

    expect(summary.totalUnits).toBe(10);
    expect(summary.valuation).toBe('NOT_AVAILABLE');
    expect(JSON.stringify(report.data)).not.toMatch(/unitPrice|costPrice|purchaseValue/);
  });

  it('keeps a reversed line visible but excludes it from the totals', async () => {
    const report = await ReportRowsService.get('products-bought', { period: 'thisMonth' }, options, phase3cScope);
    const summary = report.data.summary as Record<string, unknown>;

    expect(report.data.rows).toHaveLength(2);
    expect(summary.activeLines).toBe(1);
    expect(summary.reversedLines).toBe(1);
    expect(summary.totalUnits).toBe(10);
  });

  it('flags an active product received but not sold in the period', async () => {
    repository.soldQuantityByProduct.mockResolvedValue(new Map());
    const report = await ReportRowsService.get('products-bought', { period: 'thisMonth' }, options, phase3cScope);

    expect((report.data.summary as Record<string, unknown>).receivedNotSold).toBe(1);
    expect(report.data.rows[0]).toMatchObject({ soldInPeriod: 0 });
  });

  it('carries the linked supplier debt when one exists', async () => {
    const report = await ReportRowsService.get('products-bought', { period: 'thisMonth' }, options, phase3cScope);

    expect(report.data.rows[0]).toMatchObject({ linkedDebt: { id: 't1', amount: '99.00' } });
  });
});

function receivedItem({ id, productId, quantity, status = 'ACTIVE' }: { id: string; productId: string; quantity: number; status?: string }) {
  return {
    id, quantity, status,
    product: { id: productId, name: `Product ${productId}`, sku: `SKU-${productId}`, barcode: null, stockQuantity: 12 },
    stockMovement: { id: `m-${id}`, movementType: StockMovementType.PURCHASE_RECEIPT, quantityChange: quantity },
    reversalStockMovement: null,
    receiving: {
      id: 'r1', referenceNumber: 'INV-1', receivedOn: new Date('2026-08-02T00:00:00Z'), status: 'POSTED',
      supplier: { id: 's1', name: 'Supplier One' },
      receivedBy: { fullName: 'Admin', username: 'admin' },
      transactions: [{ id: 't1', amount: new Decimal('99.00') }],
    },
  };
}

function receivingRecord({ quantityChange }: { quantityChange: number }) {
  return {
    id: 'r1', referenceNumber: 'R1', receivedOn: new Date('2026-08-02T00:00:00Z'), status: 'POSTED',
    supplier: { id: 's1', name: 'Supplier' },
    items: [{
      id: 'i1', quantity: 5, status: 'ACTIVE', productId: 'p1', product: { name: 'Product', sku: 'SKU1' },
      stockMovement: { id: 'm1', productId: 'p1', movementType: StockMovementType.PURCHASE_RECEIPT, quantityChange, referenceType: 'SUPPLIER_RECEIVING_ITEM', referenceId: 'i1' },
      reversalStockMovement: null as null | { id: string; productId: string; movementType: StockMovementType; quantityChange: number; referenceType: string; referenceId: string },
    }],
  };
}

const phase3cScope = { mode: 'all' as const, branchIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] };

vi.mock('../../branches/branch-breakdown', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../branches/branch-breakdown')>(),
  branchLabel: vi.fn().mockResolvedValue('Phase 3C A'),
}));
