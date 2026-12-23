import type { SalesOrder } from './types/sales-orders.types';

/** One made-up delivery order, from another branch than the first one, used across the sales screen tests. */
export const testOrder: SalesOrder = {
  id: 'o1', branchId: 'b2', orderNumber: 'SO-2026-0007',
  customerId: 'c1', customer: { id: 'c1', name: 'Rami Haddad', phone: '70123456', address: 'Tyre', isActive: true },
  salesChannel: 'SHOP_DELIVERY', orderDate: '2026-12-20', deliveryDate: '2026-12-28', deliveredAt: null,
  fulfillmentStatus: 'READY_FOR_DELIVERY', paymentStatus: 'UNPAID', settlement: 'NONE',
  currency: 'USD', exchangeRate: '1.000000',
  itemsSubtotal: '300.00', itemsVatAmount: '0.00', subtotalExVat: '310.00',
  deliveryFee: '10.00', deliveryTaxTreatment: 'EXEMPT', deliveryTaxRateSnapshot: '0.000', deliveryTaxCodeSnapshot: null,
  deliveryFeeExVat: '10.00', deliveryVatAmount: '0.00', deliveryFeeIncVat: '10.00',
  vatAmount: '0.00', totalAmount: '310.00', paidAmount: '0.00', remainingAmount: '310.00',
  baseSubtotal: '300.00', baseDeliveryFee: '10.00', baseTotalAmount: '310.00', basePaidAmount: '0.00', baseRemainingAmount: '310.00',
  deliveryAddressSnapshot: 'Tyre, sea road', deliveryNotes: null, notes: null,
  debtId: null, debt: null, installmentPlanId: null, installmentPlan: null,
  createdBy: { id: 'u1', fullName: 'Admin', username: 'admin' }, updatedBy: null,
  createdAt: '2026-12-20T08:00:00.000Z', updatedAt: '2026-12-20T08:00:00.000Z', cancelledAt: null, cancelledReason: null,
  items: [{
    id: 'i1', salesOrderId: 'o1', productId: 'p2',
    product: { id: 'p2', name: 'Fridge', model: 'R2', sku: 'HC-2', barcode: null, isActive: true, trackStock: true, stockQuantity: 4, lowStockThreshold: null, costPrice: null },
    manualProductName: null, manualProductModel: null, productNameSnapshot: 'Fridge', productModelSnapshot: 'R2', skuSnapshot: 'HC-2',
    quantity: 1, unitPrice: '300.00', discountAmount: '0.00', lineTotal: '300.00', taxRateSnapshot: '0.000', taxCodeSnapshot: null,
    unitPriceExVat: '300.00', vatAmount: '0.00', lineTotalIncVat: '300.00', notes: null,
    createdAt: '2026-12-20T08:00:00.000Z', updatedAt: '2026-12-20T08:00:00.000Z',
    stockFulfillments: [], inventory: { state: 'AVAILABLE', activeFulfillmentId: null },
  }],
  returns: [],
};
