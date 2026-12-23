// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { api, auth } = vi.hoisted(() => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
  auth: { user: { id: 'u1', username: 'admin', fullName: 'Admin', role: 'ADMIN' } },
}));
vi.mock('../../../services/api', () => ({ api }));
vi.mock('../../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../products/components/ProductPicker', async () => {
  const { testProducts } = await import('./new-sale-test-products');
  return {
    ProductPicker: ({ onSelect }: { onSelect: (product: unknown) => void }) =>
      <>{Object.values(testProducts).map((product) => <button type="button" key={product.id} onClick={() => onSelect(product)}>pick {product.name}</button>)}</>,
  };
});
vi.mock('../../customers/components/CustomerPicker', () => ({
  CustomerPicker: ({ onChange }: { onChange: (id: string) => void }) => <button type="button" onClick={() => onChange('c1')}>pick Rami</button>,
}));

import { mount, settle, type } from '../../customers/test-dom';
import { field, labelled, newSaleGet, openNewSale, posted, press, ready } from './new-sale-test-page';

/**
 * The exact request New sale sends. Recorded from the page as it was before the
 * A11 restyle; the screen may change, what it sends may not.
 */
let view: ReturnType<typeof mount>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-23T09:00:00Z'));
  view = mount();
  api.get.mockImplementation(async (url: string, config?: { params?: { currency?: string } }) => newSaleGet(url, config));
  api.post.mockImplementation(async () => ({ data: { data: { id: 'o1', orderNumber: 'SO-1' } } }));
});
afterEach(() => { view.unmount(); vi.clearAllMocks(); vi.useRealTimers(); });

describe('what New sale sends', () => {
  it('for a quick cash sale', async () => {
    await openNewSale(view);
    await press('Quick sale');
    await press('pick Fan');
    await ready('Confirm sale');
    await press('Confirm sale');
    await settle(20);
    expect(posted(api.post)).toMatchInlineSnapshot(`
      [
        [
          "/sales-orders/new-sale",
          {
            "currency": "USD",
            "customerId": null,
            "debtDueDate": null,
            "idempotencyKey": "<key>",
            "items": [
              {
                "manualProductName": null,
                "productId": "p1",
                "quantity": 1,
                "stockBranchId": null,
                "stockSource": "HERE",
                "unitPrice": "100.00",
              },
            ],
            "mode": "QUICK",
            "notes": null,
            "orderDate": "2026-12-23",
            "payments": [
              {
                "amount": "100.00",
                "boxId": "box-USD",
                "currency": "USD",
                "method": "CASH",
              },
            ],
            "salesChannel": "SHOP_DIRECT",
          },
        ],
      ]
    `);
  });

  it('for a split USD and LBP payment', async () => {
    await openNewSale(view);
    await press('Quick sale');
    await press('pick Fan');
    await ready('Confirm sale');
    await type(field('Amount in USD'), '60');
    await press('LBP');
    await ready('Confirm sale');
    await press('Confirm sale');
    await settle(20);
    expect(posted(api.post)).toMatchInlineSnapshot(`
      [
        [
          "/sales-orders/new-sale",
          {
            "currency": "USD",
            "customerId": null,
            "debtDueDate": null,
            "idempotencyKey": "<key>",
            "items": [
              {
                "manualProductName": null,
                "productId": "p1",
                "quantity": 1,
                "stockBranchId": null,
                "stockSource": "HERE",
                "unitPrice": "100.00",
              },
            ],
            "mode": "QUICK",
            "notes": null,
            "orderDate": "2026-12-23",
            "paymentRate": "89500",
            "payments": [
              {
                "amount": "60",
                "boxId": "box-USD",
                "currency": "USD",
                "method": "CASH",
              },
              {
                "amount": "3580000",
                "boxId": "box-LBP",
                "currency": "LBP",
                "method": "CASH",
              },
            ],
            "salesChannel": "SHOP_DIRECT",
          },
        ],
      ]
    `);
  });

  it('for an invoice with a debt, delivery and stock from another branch', async () => {
    await openNewSale(view);
    await press('Named customer');
    await press('pick Rami');
    await press('pick Fridge');
    await settle(20);
    await type(labelled('Sale channel'), 'SHOP_DELIVERY');
    await type(labelled('Debt due date'), '2027-01-22');
    await type(labelled('Delivery date'), '2026-12-28');
    await type(labelled('Delivery fee (USD)'), '10');
    await type(labelled('Delivery address'), 'Saida old souk');
    await press('USD');
    await type(field('Amount in USD'), '50');
    await ready('Save invoice');
    await press('Save invoice');
    await settle(20);
    expect(posted(api.post)).toMatchInlineSnapshot(`
      [
        [
          "/sales-orders/new-sale",
          {
            "currency": "USD",
            "customerId": "c1",
            "debtDueDate": "2027-01-22",
            "deliveryAddressSnapshot": "Saida old souk",
            "deliveryDate": "2026-12-28",
            "deliveryFee": "10",
            "idempotencyKey": "<key>",
            "items": [
              {
                "manualProductName": null,
                "productId": "p2",
                "quantity": 1,
                "stockBranchId": "b2",
                "stockSource": "FROM_BRANCH",
                "unitPrice": "300.00",
              },
            ],
            "mode": "INVOICE",
            "notes": null,
            "orderDate": "2026-12-23",
            "payments": [
              {
                "amount": "50",
                "boxId": "box-USD",
                "currency": "USD",
                "method": "CASH",
              },
            ],
            "salesChannel": "SHOP_DELIVERY",
          },
        ],
      ]
    `);
  });
});
