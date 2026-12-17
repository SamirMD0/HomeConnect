import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { newSaleSchema } from './new-sale.validator';
import { pairLines, toEngineInput } from './new-sale.service';

const productId = randomUUID();
const base = (overrides: Record<string, unknown> = {}) => ({
  idempotencyKey: 'new-sale-key-1', mode: 'QUICK', orderDate: '2027-01-04',
  items: [{ productId, quantity: 1, unitPrice: '10.00' }],
  payments: [{ method: 'CASH', currency: 'USD', amount: '10.00', boxId: 'box' }],
  ...overrides,
});
const issues = (value: unknown) => {
  const parsed = newSaleSchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

describe('New sale request', () => {
  it('accepts a USD quick sale with a default HERE line', () => {
    const parsed = newSaleSchema.parse(base());
    expect(parsed.currency).toBe('USD');
    expect(parsed.items[0].stockSource).toBe('HERE');
  });

  it('refuses a quick sale with no payment, with delivery or a debt', () => {
    expect(issues(base({ payments: [] }))).toContain('A quick sale is paid now');
    expect(issues(base({ salesChannel: 'SHOP_DELIVERY' }))).toContain('A quick sale leaves the shop now: no delivery');
    expect(issues(base({ debtDueDate: '2027-02-01' }))).toContain('A quick sale has no debt');
  });

  it('keeps stock that is not here yet out of a quick sale', () => {
    expect(issues(base({ items: [{ productId, quantity: 1, unitPrice: '10.00', stockSource: 'WAITING' }] })))
      .toContain('A quick sale leaves now; make an invoice for stock that is not here yet');
  });

  it('needs a branch for stock from elsewhere, and none for here', () => {
    const invoice = { mode: 'INVOICE', customerId: randomUUID(), payments: [] };
    expect(issues(base({ ...invoice, items: [{ productId, quantity: 1, unitPrice: '10.00', stockSource: 'TRANSFER' }] })))
      .toContain('Choose the branch the stock comes from');
    expect(issues(base({ items: [{ productId, quantity: 1, unitPrice: '10.00', stockBranchId: randomUUID() }] })))
      .toContain('Only stock from another branch names a branch');
  });

  it('needs a customer for an invoice, and cheque details for a cheque', () => {
    expect(issues(base({ mode: 'INVOICE', payments: [] }))).toContain('An invoice needs a customer');
    expect(issues(base({ payments: [{ method: 'CHECK', currency: 'USD', amount: '10.00' }] }))).toContain('Enter the cheque details');
  });

  it('refuses LBP fractions in a split payment', () => {
    expect(issues(base({ payments: [{ method: 'CASH', currency: 'LBP', amount: '100.50' }] }))).toContain('LBP amounts must be whole numbers');
  });
});

describe('New sale on the sales order engine', () => {
  it('delivers a shop sale that leaves now, and confirms one that waits', () => {
    const quick = toEngineInput(newSaleSchema.parse(base()), '10.00');
    expect(quick).toMatchObject({ fulfillmentStatus: 'DELIVERED', salesChannel: 'SHOP_DIRECT', paidAmount: '10.00', customerId: null });
    const waiting = toEngineInput(newSaleSchema.parse(base({ mode: 'INVOICE', customerId: randomUUID(), payments: [],
      items: [{ productId, quantity: 1, unitPrice: '10.00', stockSource: 'WAITING' }] })), '0.00');
    expect(waiting.fulfillmentStatus).toBe('CONFIRMED');
  });

  it('pairs each line with its created item even when two lines share a product', () => {
    const lines = newSaleSchema.parse(base({ items: [
      { productId, quantity: 2, unitPrice: '10.00' },
      { productId, quantity: 1, unitPrice: '10.00', stockSource: 'FROM_BRANCH', stockBranchId: randomUUID() },
      { manualProductName: 'Cable', quantity: 1, unitPrice: '2.00' },
    ] })).items;
    const items = [
      { id: 'c', productId: null, manualProductName: 'Cable', quantity: 1 },
      { id: 'b', productId, manualProductName: null, quantity: 1 },
      { id: 'a', productId, manualProductName: null, quantity: 2 },
    ];
    expect(pairLines(items, lines).map(({ item, line }) => [item.id, line.stockSource])).toEqual([['a', 'HERE'], ['b', 'FROM_BRANCH'], ['c', 'HERE']]);
    expect(() => pairLines(items.slice(1), lines)).toThrow('Sale lines changed while saving');
  });
});
