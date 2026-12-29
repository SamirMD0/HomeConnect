/** RESTRICTIONS.md: a reason is never required. Every request shape that used to insist on one. */
import { describe, expect, it } from 'vitest';
import type { ZodTypeAny } from 'zod';
import { AUTO_NOTE } from '../lib/automatic-notes';
import { creditLimitOverrideFields } from './financial/credit-limits/credit-limit.validator';
import { revertPrepaidDeliverySchema } from './financial/prepaid/prepaid.validator';
import { updateSupplierReceivingMetadataSchema, voidSupplierReceivingSchema } from './inventory/receiving/supplier-receivings.validator';
import { reportStockExceptionSchema } from './inventory/stock-exceptions/stock-exceptions.routes';
import { stockMovementSchema, verifyOpeningCountSchema } from './inventory/inventory.validator';
import { unassignedStockSchema } from './inventory/unassigned-stock.routes';
import { createPricingPresetSchema, pricingPresetActionSchema } from './pricing/presets/pricing-presets.validator';
import { newSaleSchema } from './sales/new-sale/new-sale.validator';
import { damagedRecoverSchema, returnApproveSchema, returnRejectSchema, returnReverseSchema } from './sales/returns/sales-returns.routes';
import { changeSalesOrderPaymentSchema, restoreSalesOrderSchema, restoreSalesOrderStockSchema, returnSalesOrderSchema, salesOrderActionSchema, updateSalesOrderItemSchema } from './sales/sales-orders/sales-orders.validator';
import { normalizeProductBrandsSchema, productActionSchema, updateProductPricingSchema } from './service/products/products.validator';
import { transferCancelSchema } from './stock-transfers/stock-transfers.routes';
import { createSupplierPurchaseSchema } from './suppliers/purchases/supplier-purchases.validator';
import { advanceRefundSchema, boxAdjustmentSchema, handoverRejectSchema, shortageWriteOffSchema } from './treasury/treasury.routes';

const id = '11111111-1111-4111-8111-111111111111';
const key = 'key-12345678';
const day = '2026-12-28';
const BLANK = [{}, { reason: null }, { reason: '' }, { reason: '   ' }];

/** [name, schema, the rest of a good body, the text stored when no reason is typed] */
const REQUIRED_BEFORE: Array<[string, ZodTypeAny, Record<string, unknown>, string]> = [
  ['stock movement', stockMovementSchema, { movementType: 'MANUAL_ADD', quantity: 1 }, AUTO_NOTE.stockChange],
  ['opening count', verifyOpeningCountSchema, { verifiedCount: 1 }, AUTO_NOTE.openingCount],
  ['unassigned stock', unassignedStockSchema, { productId: id, quantity: 1, idempotencyKey: key }, AUTO_NOTE.unassignedStock],
  ['receiving edit', updateSupplierReceivingMetadataSchema, {}, AUTO_NOTE.receivingEdited],
  ['receiving void', voidSupplierReceivingSchema, {}, AUTO_NOTE.receivingVoided],
  ['missing stock', reportStockExceptionSchema, { productId: id, kind: 'MISSING', quantity: 1 }, AUTO_NOTE.reportedMissing],
  ['not sellable stock', reportStockExceptionSchema, { productId: id, kind: 'NOT_SELLABLE', quantity: 1 }, AUTO_NOTE.reportedNotSellable],
  ['transfer cancel', transferCancelSchema, {}, AUTO_NOTE.transferCancelled],
  ['return', returnSalesOrderSchema, { idempotencyKey: key, refundMethod: 'NONE', items: [{ salesOrderItemId: id, quantity: 1, stockDisposition: 'SELLABLE' }] }, AUTO_NOTE.goodsReturned],
  ['return rejection', returnRejectSchema, {}, AUTO_NOTE.returnRejected],
  ['return reversal', returnReverseSchema, {}, AUTO_NOTE.returnReversed],
  ['damaged return recovery', damagedRecoverSchema, {}, AUTO_NOTE.damagedRecovered],
  ['order money unlink', salesOrderActionSchema, {}, AUTO_NOTE.orderLinkRemoved],
  ['order restore', restoreSalesOrderSchema, { status: 'DRAFT' }, AUTO_NOTE.orderRestored],
  ['order payment change', changeSalesOrderPaymentSchema, { paidAmount: '1' }, AUTO_NOTE.orderPaymentChanged],
  ['order stock return', restoreSalesOrderStockSchema, { fulfillmentIds: [id] }, AUTO_NOTE.orderStockReturned],
  ['prepaid delivery revert', revertPrepaidDeliverySchema, {}, AUTO_NOTE.none],
  ['pricing preset action', pricingPresetActionSchema, {}, AUTO_NOTE.pricingPreset],
  ['brand fix', normalizeProductBrandsSchema, { sourceBrands: ['lg'], targetBrand: 'LG' }, AUTO_NOTE.brandsTidied],
  ['product price', updateProductPricingSchema, { costPrice: '10' }, AUTO_NOTE.priceChanged],
  ['cash box adjustment', boxAdjustmentSchema, { amount: '1', businessDate: day, requestId: id }, AUTO_NOTE.boxAdjusted],
  ['handover rejection', handoverRejectSchema, {}, AUTO_NOTE.handoverRejected],
  ['shortage write-off', shortageWriteOffSchema, { businessDate: day }, AUTO_NOTE.shortageWrittenOff],
  ['deposit refund', advanceRefundSchema, { amount: '1', requestId: id, boxId: id, businessDate: day }, AUTO_NOTE.depositRefunded],
];

describe('a reason is never required', () => {
  it.each(REQUIRED_BEFORE)('%s: blank or missing is stored as the automatic text', (_name, schema, body, automatic) => {
    for (const blank of BLANK) expect(schema.parse({ ...body, ...blank })).toMatchObject({ reason: automatic });
    expect(schema.parse({ ...body, reason: 'Typed by hand' })).toMatchObject({ reason: 'Typed by hand' });
    expect(schema.parse({ ...body, reason: 'x' })).toMatchObject({ reason: 'x' });
  });

  it('keeps optional notes that have their own fallback empty, not invented', () => {
    for (const [schema, field, body] of [
      [returnApproveSchema, 'reason', {}], [returnApproveSchema, 'windowOverrideReason', {}],
      [updateSalesOrderItemSchema, 'reason', {}], [productActionSchema, 'reason', {}],
    ] as Array<[ZodTypeAny, string, object]>) {
      expect((schema.parse({ ...body, [field]: '  ' }) as Record<string, unknown>)[field]).toBeUndefined();
    }
  });

  it('lets an admin override the return window with no reason typed, only by choosing it', () => {
    const body = { idempotencyKey: key, refundMethod: 'NONE', items: [{ salesOrderItemId: id, quantity: 1, stockDisposition: 'SELLABLE' }] };
    expect(returnSalesOrderSchema.parse({ ...body, overrideReturnWindow: true })).toMatchObject({ windowOverrideReason: AUTO_NOTE.lateReturn });
    expect(returnSalesOrderSchema.parse(body).windowOverrideReason).toBeUndefined();
    expect(() => returnSalesOrderSchema.parse({ ...body, windowOverrideReason: 'late' })).toThrow();
  });

  it('takes a bill total set by hand with no reason', () => {
    const bill = { currency: 'USD', transactionDate: day, description: 'Bill', amountOverride: '90',
      lines: [{ kind: 'EXISTING_PRODUCT', productId: id, quantity: 1, unitPrice: '100' }] };
    const parsed = createSupplierPurchaseSchema.safeParse(bill);
    expect(parsed.success ? parsed.data.amountOverrideReason : parsed.error.issues).toBe(AUTO_NOTE.billTotalByHand);
  });

  it('accepts the explicit override flags, and blank override reasons', () => {
    expect(creditLimitOverrideFields.creditLimitOverrideReason.parse('  ')).toBeUndefined();
    const flags = newSaleSchema.shape as unknown as Record<string, ZodTypeAny>;
    expect(flags.confirmBelowMinimumPrice?.parse(true)).toBe(true);
    expect(flags.confirmCustomRate?.parse(true)).toBe(true);
    expect(flags.overrideReason!.parse('  ')).toBeUndefined();
    expect(createPricingPresetSchema.shape.reason.parse(undefined)).toBe(AUTO_NOTE.pricingPreset);
  });
});
