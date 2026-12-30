import { describe, expect, it } from 'vitest';
import {
  PRODUCT_FIELD_POLICY,
  SERVICE_JOB_FIELD_POLICY,
  containsSensitiveProductFields,
  containsSensitiveServiceJobFields,
  projectCostVisibility,
} from './service-policy';

describe('service mutation policy', () => {
  it.each(['EMPLOYEE', 'ACCOUNTANT'])('hides Phase 3B profit and saved FX from %s while preserving advance held', role => {
    const source = { advanceHeld: { USD: '30.00', LBP: '0' }, advanceHeldUsd: '30.00',
      applications: [{ amount: '895000', fxDifferenceUsd: '1.25' }], fxOpeningRate: '89500', gainUsd: '0.56', exchangeDifferences: '1.81', netProfit: '401.81' };
    expect(projectCostVisibility(source, role)).toEqual({ advanceHeld: { USD: '30.00', LBP: '0' }, advanceHeldUsd: '30.00', applications: [{ amount: '895000' }] });
    expect(projectCostVisibility(source, 'ADMIN')).toBe(source);
  });
  it.each(['EMPLOYEE', 'ACCOUNTANT', undefined])('hides every nested cost snapshot from %s without changing dates or sale amounts', role => {
    const createdAt = new Date('2026-12-04T00:00:00Z');
    const source = {createdAt, amount: '500.00', averageCostUsd: '100.000000', inventoryValueUsd: '1000.000000',
      valuedQuantity: 10, costBasis: 'ACTUAL', product: {costPrice: '100', costStartingValueUsd: '900', costBackfilledAt: createdAt},
      fulfillments: [{quantity: 1, unitCostUsd: '100', costUsd: '100', costBasis: 'ACTUAL'}],
      returns: [{quantity: 1, damagedLossUsd: '100', costUsd: '100'}], profit: {grossProfit: '400'}, losses: {totalLossUsd: '100'}};
    expect(projectCostVisibility(source, role)).toEqual({createdAt, amount: '500.00', product: {},
      fulfillments: [{quantity: 1}], returns: [{quantity: 1}]});
    expect(source.inventoryValueUsd).toBe('1000.000000');
    expect(projectCostVisibility(source, 'ADMIN')).toBe(source);
  });
  it('classifies every planned product field', () => {
    expect(Object.keys(PRODUCT_FIELD_POLICY).sort()).toEqual(
      [
        'barcode', 'brand', 'discount', 'isActive', 'model', 'name', 'notes', 'price',
        'imageUrl', 'costPrice', 'pricingPresetId', 'useCustomPricing', 'customExpensePercent',
        'customProfitPercent', 'customDiscountBufferPercent', 'customInstallmentMarkupPercent',
        'customDownPaymentPercent', 'customInstallmentMonths', 'customCalculationMode',
        'installmentEnabled', 'taxProfileId', 'priceIncludesVat',
        'sku', 'labelBarcodeSource', 'trackStock', 'stockQuantity', 'lowStockThreshold',
        'specifications', 'specificationNotes',
        'categoryId',
        'featureHighlights',
        'pricingCardTemplateId',
      ].sort()
    );
    expect(containsSensitiveProductFields(['price'])).toBe(true);
    expect(containsSensitiveProductFields(['categoryId'])).toBe(true);
    expect(containsSensitiveProductFields(['notes'])).toBe(false);
    expect(containsSensitiveProductFields(['costPrice'])).toBe(true);
    expect(containsSensitiveProductFields(['imageUrl'])).toBe(false);
    expect(containsSensitiveProductFields(['sku', 'stockQuantity'])).toBe(true);
    expect(containsSensitiveProductFields(['specifications', 'specificationNotes'])).toBe(false);
    expect(containsSensitiveProductFields(['featureHighlights'])).toBe(true);
    expect(containsSensitiveProductFields(['pricingCardTemplateId'])).toBe(true);
  });

  it('keeps routine service notes and manual text non-sensitive', () => {
    expect(Object.keys(SERVICE_JOB_FIELD_POLICY)).toHaveLength(29);
    // Staff may correct the quantity; who repairs the job stays with admins once given.
    expect(containsSensitiveServiceJobFields(['quantity'])).toBe(false);
    expect(containsSensitiveServiceJobFields(['repairById'])).toBe(true);
    expect(containsSensitiveServiceJobFields(['notes', 'requestedPartName'])).toBe(false);
    // M3: the device serial and the accessories received are routine intake details.
    expect(containsSensitiveServiceJobFields(['serialNumber', 'accessoriesReceived'])).toBe(false);
    expect(containsSensitiveServiceJobFields(['notes', 'finalPrice'])).toBe(true);
  });
});
