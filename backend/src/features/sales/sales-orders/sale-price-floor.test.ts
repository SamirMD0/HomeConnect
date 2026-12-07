import { Currency, PricingCalculationMode, PricingRoundingMode } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkPriceFloors, effectiveUnitPrice, resolvePriceFloor } from './sale-price-floor';

const { taxRepository } = vi.hoisted(() => ({
  taxRepository: { requireEffectiveProfile: vi.fn(async () => ({ code: 'LB_STANDARD', taxRate: { ratePercent: '11.000' } })) },
}));
vi.mock('../../tax/tax.repository', () => ({ TaxRepository: taxRepository }));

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
  priceIncludesVat: false, taxProfileId: null,
  ...overrides,
});

describe('sale price floor', () => {
  beforeEach(() => taxRepository.requireEffectiveProfile.mockClear());
  it('uses the label hidden minimum when it can be computed', () => {
    expect(resolvePriceFloor(productOf() as never, { defaultPreset: null, secretPreset: bestPrice as never }))
      .toEqual({ amount: new Decimal('380.00'), source: 'LABEL_HIDDEN_PRICE', basis: 'QUOTED' });
  });

  it('falls back to cost without a secret preset, and has no floor without a cost', () => {
    expect(resolvePriceFloor(productOf() as never, { defaultPreset: null, secretPreset: null }))
      .toEqual({ amount: new Decimal(370), source: 'COST_PRICE', basis: 'EX_VAT' });
    expect(resolvePriceFloor(productOf({ costPrice: null }) as never, { defaultPreset: null, secretPreset: bestPrice as never })).toBeNull();
  });

  it('compares the unit price after the line discount', () => {
    expect(effectiveUnitPrice({ quantity: 2, unitPrice: '400.00', discountAmount: '50.00' }).toFixed(2)).toBe('375.00');
  });

  const txWith = (product: Record<string, unknown>, secret: unknown = bestPrice) => ({
    product: { findMany: vi.fn().mockResolvedValue([product]) },
    pricingPreset: { findFirst: vi.fn().mockResolvedValue(null) },
    labelSecretSettings: { findFirst: vi.fn().mockResolvedValue(secret ? { defaultPricingPreset: secret } : null) },
  });
  const on = new Date('2026-12-01T00:00:00Z');
  const line = (unitPrice: string, discountAmount: string | null = null, extra: Record<string, unknown> = {}) => ({ productId: 'p1', quantity: 1, unitPrice, discountAmount, ...extra });
  const employee = { userId: 'e', role: 'EMPLOYEE' };
  const adminUser = { userId: 'a', role: 'ADMIN' };

  it('lets anyone sell at or above the floor', async () => {
    await expect(checkPriceFloors([line('380.00')], employee, null, on, txWith(productOf()) as never)).resolves.toEqual([]);
  });

  it('refuses an employee below the floor without revealing it', async () => {
    await expect(checkPriceFloors([line('400.00', '21.00')], employee, null, on, txWith(productOf()) as never)).rejects.toMatchObject({ statusCode: 403 });
    await expect(checkPriceFloors([line('379.00')], employee, null, on, txWith(productOf()) as never)).rejects.not.toThrow('380');
  });

  it('requires an admin reason below the floor and returns the lines to audit', async () => {
    await expect(checkPriceFloors([line('370.00')], adminUser, null, on, txWith(productOf()) as never)).rejects.toMatchObject({ statusCode: 400 });
    await expect(checkPriceFloors([line('370.00')], adminUser, 'Clearance of display unit', on, txWith(productOf()) as never)).resolves.toEqual([{
      productId: 'p1', productName: 'LG QNED 55', effectiveUnitPrice: '370.00', effectiveUnitPriceExVat: '370.00',
      floorExVat: '380.00', floorSource: 'LABEL_HIDDEN_PRICE', priceIncludesVat: false,
    }]);
  });

  describe('VAT basis', () => {
    // 11% VAT on the product's profile.
    const vatInclusive = productOf({ priceIncludesVat: true, taxProfileId: 'standard' });

    it('compares an ex-VAT cost with an ex-VAT quoted price (product price excludes VAT)', async () => {
      await expect(checkPriceFloors([line('370.00')], employee, null, on, txWith(productOf(), null) as never)).resolves.toEqual([]);
      await expect(checkPriceFloors([line('369.99')], employee, null, on, txWith(productOf(), null) as never)).rejects.toMatchObject({ statusCode: 403 });
      expect(taxRepository.requireEffectiveProfile).not.toHaveBeenCalled();
    });

    it('takes VAT out of a VAT-inclusive quoted price before comparing it with the ex-VAT cost', async () => {
      // $400 including 11% VAT is $360.36 without it: below a $370 cost, even though 400 > 370.
      const lines = await checkPriceFloors([line('400.00')], adminUser, 'Matching a competitor', on, txWith(vatInclusive, null) as never);
      expect(lines).toEqual([expect.objectContaining({ effectiveUnitPrice: '400.00', effectiveUnitPriceExVat: '360.36', floorExVat: '370.00', floorSource: 'COST_PRICE', priceIncludesVat: true })]);
      expect(taxRepository.requireEffectiveProfile).toHaveBeenCalledWith('standard', on, expect.anything());
      // $411 including VAT is $370.27 without it: at or above cost.
      await expect(checkPriceFloors([line('411.00')], employee, null, on, txWith(vatInclusive, null) as never)).resolves.toEqual([]);
    });

    it('compares a VAT-inclusive label price with a VAT-inclusive quoted price on the same basis', async () => {
      // The hidden price comes from the same engine as the shelf price, so both carry VAT here.
      await expect(checkPriceFloors([line('380.00')], employee, null, on, txWith(vatInclusive) as never)).resolves.toEqual([]);
      const lines = await checkPriceFloors([line('379.00')], adminUser, 'Matching a competitor', on, txWith(vatInclusive) as never);
      expect(lines[0]).toMatchObject({ floorSource: 'LABEL_HIDDEN_PRICE', effectiveUnitPriceExVat: '341.44', floorExVat: '342.34' });
    });

    it('uses the product flag, not the line flag, for a catalog line', async () => {
      await expect(checkPriceFloors([line('400.00', null, { priceIncludesVat: false })], employee, null, on, txWith(vatInclusive, null) as never))
        .rejects.toMatchObject({ statusCode: 403 });
    });

    it('applies no floor to a manual line, whatever its VAT flag', async () => {
      const tx = txWith(productOf());
      await expect(checkPriceFloors([{ productId: null, quantity: 1, unitPrice: '1.00', priceIncludesVat: true } as never], employee, null, on, tx as never)).resolves.toEqual([]);
      expect(tx.product.findMany).not.toHaveBeenCalled();
    });
  });
});
