import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

vi.mock('../../lib/prisma', () => ({ prisma: {} }));
import { cardPriceOf, decideCardStatus, loadCardStatus, type CardStatusDependencies } from './card-status';

const at = (day: number) => new Date(Date.UTC(2027, 2, day, 9));
const deps = (over: Partial<Record<keyof CardStatusDependencies, unknown>> = {}) => ({
  product: vi.fn().mockResolvedValue({ pricingCardTemplateId: null, category: { name: 'Washers' }, pricingPreset: null }),
  profile: vi.fn().mockResolvedValue({ defaultPricingCardTemplateId: 'tpl-1', categoryDefaultTemplates: null }),
  template: vi.fn().mockResolvedValue({ name: 'Standard card', isActive: true }),
  snapshot: vi.fn().mockResolvedValue(null),
  jobItem: vi.fn().mockResolvedValue(null),
  ...over,
}) as unknown as CardStatusDependencies;
const record = (price: string, over: Record<string, unknown> = {}) => ({ id: 'p-1', netPrice: price, priceCurrency: 'USD', pricing: null, ...over });

describe('the price a card shows', () => {
  it('is the VAT inclusive cash price when VAT is presented, else the net selling price', () => {
    expect(cardPriceOf({ pricing: { pricingAvailable: true, cashPrice: '10.00', cashPriceIncVat: '11.00' }, netPrice: '9.00' })).toBe('11.00');
    expect(cardPriceOf({ pricing: { pricingAvailable: true, cashPrice: '10.00', cashPriceIncVat: null }, netPrice: '9.00' })).toBe('10.00');
    expect(cardPriceOf({ pricing: { pricingAvailable: false }, netPrice: '9.00' })).toBe('9.00');
    expect(cardPriceOf({})).toBeNull();
  });
});

describe('deciding changed since the last print', () => {
  const base = { hasTemplate: true, currentPrice: '12.50', currentCurrency: 'USD' };
  it('has no card without a template, before anything is looked at', () => {
    expect(decideCardStatus({ ...base, hasTemplate: false, last: { price: '12.50', currency: 'USD' } })).toBe('NO_TEMPLATE');
  });
  it('is never printed with no record', () => expect(decideCardStatus({ ...base, last: null })).toBe('NEVER_PRINTED'));
  it('is current when the price matches to two decimals', () => {
    expect(decideCardStatus({ ...base, last: { price: '12.5', currency: 'USD' } })).toBe('CURRENT');
    expect(decideCardStatus({ ...base, last: { price: '12.504', currency: 'USD' } })).toBe('CURRENT');
  });
  it('is changed when the price or the currency differs', () => {
    expect(decideCardStatus({ ...base, last: { price: '12.00', currency: 'USD' } })).toBe('PRICE_CHANGED');
    expect(decideCardStatus({ ...base, last: { price: '12.50', currency: 'LBP' } })).toBe('PRICE_CHANGED');
  });
  it('is changed when a price appears or disappears', () => {
    expect(decideCardStatus({ ...base, currentPrice: null, last: { price: '12.50', currency: 'USD' } })).toBe('PRICE_CHANGED');
    expect(decideCardStatus({ ...base, last: { price: null, currency: 'USD' } })).toBe('PRICE_CHANGED');
  });
});

describe('loading a product card status', () => {
  it('has no template when none resolves or the resolved one is inactive', async () => {
    const none = await loadCardStatus(record('12.50'), deps({ profile: vi.fn().mockResolvedValue({ defaultPricingCardTemplateId: null, categoryDefaultTemplates: null }) }));
    expect(none).toMatchObject({ status: 'NO_TEMPLATE', hasTemplate: false, templateName: null });
    const off = await loadCardStatus(record('12.50'), deps({ template: vi.fn().mockResolvedValue({ name: 'Old', isActive: false }) }));
    expect(off).toMatchObject({ status: 'NO_TEMPLATE', hasTemplate: false });
  });

  it('is never printed with a template and no record, naming the template', async () => {
    expect(await loadCardStatus(record('12.50'), deps())).toMatchObject({ status: 'NEVER_PRINTED', hasTemplate: true, templateName: 'Standard card',
      templateSource: 'SHOP_DEFAULT', lastPrintedAt: null, currentPrice: '12.50', currentCurrency: 'USD' });
  });

  it('uses a phone request marked printed, with the price it stored', async () => {
    const jobItem = vi.fn().mockResolvedValue({ printedPrice: new Prisma.Decimal('12.5'), printedCurrency: 'USD', job: { printedAt: at(3) } });
    expect(await loadCardStatus(record('12.50'), deps({ jobItem }))).toMatchObject({ status: 'CURRENT', lastPrintedVia: 'PHONE_REQUEST', lastPrintedPrice: '12.50', lastPrintedAt: at(3).toISOString() });
    expect(await loadCardStatus(record('14.00'), deps({ jobItem }))).toMatchObject({ status: 'PRICE_CHANGED', currentPrice: '14.00' });
  });

  it('takes the newest of a desktop snapshot and a phone request', async () => {
    const snapshot = vi.fn().mockResolvedValue({ generatedAt: at(5), publicPrice: new Prisma.Decimal('14.00'), currencyCode: 'USD' });
    const jobItem = vi.fn().mockResolvedValue({ printedPrice: new Prisma.Decimal('12.50'), printedCurrency: 'USD', job: { printedAt: at(3) } });
    expect(await loadCardStatus(record('14.00'), deps({ snapshot, jobItem }))).toMatchObject({ status: 'CURRENT', lastPrintedVia: 'DESKTOP' });
    const later = vi.fn().mockResolvedValue({ printedPrice: new Prisma.Decimal('12.50'), printedCurrency: 'USD', job: { printedAt: at(9) } });
    expect(await loadCardStatus(record('14.00'), deps({ snapshot, jobItem: later }))).toMatchObject({ status: 'PRICE_CHANGED', lastPrintedVia: 'PHONE_REQUEST' });
  });

  it('never carries a cost field', async () => {
    expect(JSON.stringify(await loadCardStatus(record('12.50'), deps()))).not.toMatch(/cost/i);
  });
});
