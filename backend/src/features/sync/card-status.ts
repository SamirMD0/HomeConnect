import { Decimal } from '@prisma/client/runtime/library';
import { prisma } from '../../lib/prisma';
import { resolvePricingCardTemplate } from '../pricing-card/template-resolver';

/**
 * Where a product stands on its price card. The shop PC decides; a phone only shows it.
 *
 * - NO_TEMPLATE: no template resolves for the product (its own, its category's, then the shop default),
 *   so no card can be printed.
 * - NEVER_PRINTED: a template resolves but the PC has no record of a card printed for the product.
 * - CURRENT: the price the card would show today equals the price on the last printed card.
 * - PRICE_CHANGED: it differs. This is the shop's "cards to reprint" list.
 *
 * "Last print" is the newest of two records the PC keeps: a pricing card print snapshot (written by an
 * administrator's desktop print when the shop profile has snapshots on) and a phone print request
 * the desktop marked printed (which stores the price the card showed at that moment). A card printed any
 * other way (labels, a non-administrator's print without a request) leaves no record and is not known.
 * "Price" is the cash price the card shows (VAT inclusive when the shop presents VAT, else the net selling
 * price), compared with its currency to two decimals.
 */
export type CardStatusCode = 'NO_TEMPLATE' | 'NEVER_PRINTED' | 'CURRENT' | 'PRICE_CHANGED';
export interface CardStatus {
  status: CardStatusCode; hasTemplate: boolean; templateId: string | null; templateName: string | null;
  templateSource: 'PRODUCT' | 'CATEGORY' | 'SHOP_DEFAULT' | null;
  lastPrintedAt: string | null; lastPrintedPrice: string | null; lastPrintedCurrency: string | null; lastPrintedVia: 'DESKTOP' | 'PHONE_REQUEST' | null;
  currentPrice: string | null; currentCurrency: string | null;
}

interface PricedRecord {
  netPrice?: string | null; priceCurrency?: string | null;
  pricing?: { pricingAvailable?: boolean; cashPrice?: string | null; cashPriceIncVat?: string | null } | null;
}
/** The price a card shows for a product record: what `toLabelPayload` puts in `cashPrice`. */
export function cardPriceOf(record: PricedRecord): string | null {
  const pricing = record.pricing;
  if (pricing?.pricingAvailable) return pricing.cashPriceIncVat ?? pricing.cashPrice ?? null;
  return record.netPrice ?? null;
}

const same = (a: string, b: string) => { try { return new Decimal(a).toDecimalPlaces(2).eq(new Decimal(b).toDecimalPlaces(2)); } catch { return a === b; } };

/** The pure decision. `last` is the newest print record, if any. */
export function decideCardStatus(input: { hasTemplate: boolean; currentPrice: string | null; currentCurrency: string | null;
  last: { price: string | null; currency: string | null } | null }): CardStatusCode {
  if (!input.hasTemplate) return 'NO_TEMPLATE';
  if (!input.last) return 'NEVER_PRINTED';
  const priceSame = input.currentPrice === null || input.last.price === null
    ? input.currentPrice === input.last.price : same(input.currentPrice, input.last.price);
  const currencySame = !input.currentCurrency || !input.last.currency || input.currentCurrency === input.last.currency;
  return priceSame && currencySame ? 'CURRENT' : 'PRICE_CHANGED';
}

const defaults = {
  product: (id: string) => prisma.product.findUnique({ where: { id }, select: {
    pricingCardTemplateId: true, category: { select: { name: true } }, pricingPreset: { select: { productType: true } } } }),
  profile: () => prisma.shopProfile.findFirst({ select: { defaultPricingCardTemplateId: true, categoryDefaultTemplates: true } }),
  template: (id: string) => prisma.pricingCardTemplate.findUnique({ where: { id }, select: { name: true, isActive: true } }),
  snapshot: (productId: string) => prisma.pricingCardPrint.findFirst({ where: { productId }, orderBy: { generatedAt: 'desc' },
    select: { generatedAt: true, publicPrice: true, currencyCode: true } }),
  jobItem: (productId: string) => prisma.printJobItem.findFirst({
    where: { productId, job: { kind: 'PRICING_CARD', status: 'PRINTED', printedAt: { not: null } } }, orderBy: { job: { printedAt: 'desc' } },
    select: { printedPrice: true, printedCurrency: true, job: { select: { printedAt: true } } } }),
};
export type CardStatusDependencies = typeof defaults;

/** The card status of one product record (the product as the phone's product record carries it). */
export async function loadCardStatus(record: PricedRecord & { id: string }, deps = defaults): Promise<CardStatus> {
  const [product, profile, snapshot, jobItem] = await Promise.all([deps.product(record.id), deps.profile(), deps.snapshot(record.id), deps.jobItem(record.id)]);
  const resolution = resolvePricingCardTemplate({
    productTemplateId: product?.pricingCardTemplateId, productCategory: product?.category?.name,
    legacyProductType: product?.pricingPreset?.productType, categoryDefaultTemplates: profile?.categoryDefaultTemplates ?? null,
    shopDefaultTemplateId: profile?.defaultPricingCardTemplateId ?? null,
  });
  const template = resolution.resolvedTemplateId ? await deps.template(resolution.resolvedTemplateId) : null;
  const hasTemplate = Boolean(template?.isActive);
  const fromJob = jobItem?.job.printedAt ? { at: jobItem.job.printedAt, price: jobItem.printedPrice?.toFixed(2) ?? null,
    currency: jobItem.printedCurrency ?? null, via: 'PHONE_REQUEST' as const } : null;
  const fromSnapshot = snapshot ? { at: snapshot.generatedAt, price: snapshot.publicPrice.toFixed(2), currency: snapshot.currencyCode, via: 'DESKTOP' as const } : null;
  const last = fromJob && fromSnapshot ? (fromJob.at >= fromSnapshot.at ? fromJob : fromSnapshot) : fromJob ?? fromSnapshot;
  const currentPrice = cardPriceOf(record);
  const currentCurrency = record.priceCurrency ?? null;
  return {
    status: decideCardStatus({ hasTemplate, currentPrice, currentCurrency, last }),
    hasTemplate, templateId: hasTemplate ? resolution.resolvedTemplateId : null, templateName: hasTemplate ? template!.name : null,
    templateSource: hasTemplate && resolution.source !== 'MISSING' ? resolution.source : null,
    lastPrintedAt: last?.at.toISOString() ?? null, lastPrintedPrice: last?.price ?? null, lastPrintedCurrency: last?.currency ?? null,
    lastPrintedVia: last?.via ?? null, currentPrice, currentCurrency,
  };
}
