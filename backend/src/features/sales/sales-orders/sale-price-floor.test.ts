import { Currency, PricingCalculationMode, PricingRoundingMode } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { describe, expect, it, vi } from 'vitest';
import { checkPriceFloors, effectiveUnitPrice, resolvePriceFloor } from './sale-price-floor';

const presetOf = (overrides: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111', name: 'Retail', productType: null,
  expensePercent: new Decimal(0), profitPercent: new Decimal(0), discountBufferPercent: new Decimal('8.109'),
  installmentMarkupPercent: new Decimal(0), downPaymentPercent: new Decimal(100), defaultInstallmentMonths: 1,
  calculationMode: PricingCalculationMode.SIMPLE, roundingMode: PricingRoundingMode.NEAREST_1,
  isDefault: true, isLabelSecretAllowed: false, isActive: true, notes: null, archivedAt: null, archivedReason: null,
  createdById: 'u', updatedById: null, createdAt: new Date(), updatedAt: new Date(),
  ...overrides,
});
// $370 cost: public price $400, hidden "best price" $380 (see label-secret-price.test.ts).
const retail = presetOf();
const bestPrice = presetOf({ id: '22222222-2222-4222-8222-222222222222', name: 'Best price', discountBufferPercent: new Decimal(0), profitPercent: new Decimal('2.703'), isDefault: false, isLabelSecretAllowed: true });

const productOf = (overrides: Record<string, unknown> = {}) => ({
  id: 'p1', name: 'LG QNED 55', priceCurrency: Currency.USD, price: null,
  costPrice: new Decimal(370), pricingPresetId: retail.id, pricingPreset: retail, useCustomPricing: false, installmentEnabled: false,
  customExpensePercent: null, customProfitPercent: null, customDiscountBufferPercent: null, customInstallmentMarkupPercent: null,
  customDownPaymentPercent: null, customInstallmentMonths: null, customCalculationMode: null,
  ...overrides,
});

describe('sale price floor', () => {
  it('uses the label hidden minimum when it can be computed', () => {
    expect(resolvePriceFloor(productOf() as never, { defaultPreset: null, secretPreset: bestPrice as never }))
      .toEqual({ amount: new Decimal('380.00'), source: 'LABEL_HIDDEN_PRICE' });
  });

  it('falls back to cost without a secret preset, and has no floor without a cost', () => {
    expect(resolvePriceFloor(productOf() as never, { defaultPreset: null, secretPreset: null }))
      .toEqual({ amount: new Decimal(370), source: 'COST_PRICE' });
    expect(resolvePriceFloor(productOf({ costPrice: null }) as never, { defaultPreset: null, secretPreset: bestPrice as never })).toBeNull();
  });

  it('compares the unit price after the line discount', () => {
    expect(effectiveUnitPrice({ quantity: 2, unitPrice: '400.00', discountAmount: '50.00' }).toFixed(2)).toBe('375.00');
  });

  const txWith = (product: Record<string, unknown>) => ({
    product: { findMany: vi.fn().mockResolvedValue([product]) },
    pricingPreset: { findFirst: vi.fn().mockResolvedValue(null) },
    labelSecretSettings: { findFirst: vi.fn().mockResolvedValue({ defaultPricingPreset: bestPrice }) },
  });
  const line = (unitPrice: string, discountAmount: string | null = null) => ({ productId: 'p1', quantity: 1, unitPrice, discountAmount });

  it('lets anyone sell at or above the floor', async () => {
    await expect(checkPriceFloors([line('380.00')], { userId: 'e', role: 'EMPLOYEE' }, null, txWith(productOf()) as never)).resolves.toEqual([]);
  });

  it('refuses an employee below the floor without revealing it', async () => {
    const attempt = checkPriceFloors([line('400.00', '21.00')], { userId: 'e', role: 'EMPLOYEE' }, null, txWith(productOf()) as never);
    await expect(attempt).rejects.toMatchObject({ statusCode: 403 });
    await expect(checkPriceFloors([line('379.00')], { userId: 'e', role: 'EMPLOYEE' }, null, txWith(productOf()) as never))
      .rejects.not.toThrow('380');
  });

  it('requires an admin reason below the floor and returns the lines to audit', async () => {
    await expect(checkPriceFloors([line('370.00')], { userId: 'a', role: 'ADMIN' }, null, txWith(productOf()) as never))
      .rejects.toMatchObject({ statusCode: 400 });
    await expect(checkPriceFloors([line('370.00')], { userId: 'a', role: 'ADMIN' }, 'Clearance of display unit', txWith(productOf()) as never))
      .resolves.toEqual([{ productId: 'p1', productName: 'LG QNED 55', effectiveUnitPrice: '370.00', floor: '380.00', floorSource: 'LABEL_HIDDEN_PRICE' }]);
  });

  it('ignores manual lines', async () => {
    const tx = txWith(productOf());
    await expect(checkPriceFloors([{ productId: null, quantity: 1, unitPrice: '1.00' }], { userId: 'e', role: 'EMPLOYEE' }, null, tx as never)).resolves.toEqual([]);
    expect(tx.product.findMany).not.toHaveBeenCalled();
  });
});
