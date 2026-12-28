import { PricingPreset, Prisma, Role } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { AuthorizationError, ValidationError } from '../../../lib/errors';
import { moneyToApiString } from '../../financial/domain/money';
import { ProductPricingRecord, resolveLabelSecretPrice, resolveProductPricing } from '../../pricing/calculator/pricing-resolution';
import { TaxRepository } from '../../tax/tax.repository';
import type { SalesMutationUser } from '../domain/sales-types';

/**
 * The lowest unit price a non-admin may sell a catalog product for.
 *
 * Rule (owner decision on finding #8, chosen in Phase 1):
 *  1. The label's hidden minimum price, when it can be computed: the price
 *     before discount buffer from the admin-chosen secret-label preset. This
 *     is the same figure the salesperson reads from the code on the label.
 *  2. Otherwise the product's cost price.
 *  3. With neither, no floor applies (manual lines and uncosted products).
 *
 * VAT basis. Both sides are compared EX-VAT, in the product's currency (sale
 * and product currencies always match):
 *  - costPrice is ex-VAT (purchases set it from the line's unitPriceExVat);
 *  - the label hidden price comes from the same engine as the label's public
 *    price, so it is quoted on the product's own basis (priceIncludesVat);
 *  - the sale's unit price is quoted on the product's basis too: for a catalog
 *    line the product's priceIncludesVat wins over the line's flag (as in
 *    prepareItems). Manual lines have no product and no floor.
 * A quoted figure is made ex-VAT with the rate of the product's tax profile
 * (or the default profile) effective on the order date.
 */
export type PriceFloorSource = 'LABEL_HIDDEN_PRICE' | 'COST_PRICE';
/** QUOTED: on the product's priceIncludesVat basis. EX_VAT: always without VAT. */
export interface PriceFloor { amount: Decimal; source: PriceFloorSource; basis: 'QUOTED' | 'EX_VAT' }

export interface PricingContext {
  defaultPreset: PricingPreset | null;
  secretPreset: PricingPreset | null;
}

export function resolvePriceFloor(product: ProductPricingRecord, context: PricingContext): PriceFloor | null {
  if (!product.costPrice) return null;
  const publicPricing = resolveProductPricing(product, context.defaultPreset);
  const secret = resolveLabelSecretPrice(product, context.secretPreset, publicPricing);
  if (secret.hiddenPrice) return { amount: new Decimal(secret.hiddenPrice), source: 'LABEL_HIDDEN_PRICE', basis: 'QUOTED' };
  return { amount: new Decimal(product.costPrice.toString()), source: 'COST_PRICE', basis: 'EX_VAT' };
}

/** Removes VAT from a figure quoted on a VAT-inclusive basis. Unrounded, for comparison only. */
export function toExVat(amount: Decimal, priceIncludesVat: boolean, ratePercent: Decimal | string): Decimal {
  if (!priceIncludesVat) return amount;
  return amount.dividedBy(new Decimal(ratePercent.toString()).dividedBy(100).plus(1));
}

export async function loadPricingContext(tx: Prisma.TransactionClient): Promise<PricingContext> {
  const [defaultPreset, settings] = await Promise.all([
    tx.pricingPreset.findFirst({ where: { isDefault: true, isActive: true, archivedAt: null } }),
    tx.labelSecretSettings.findFirst({ include: { defaultPricingPreset: true } }),
  ]);
  const candidate = settings?.defaultPricingPreset ?? null;
  const secretPreset = candidate && candidate.isLabelSecretAllowed && candidate.isActive && !candidate.archivedAt ? candidate : null;
  return { defaultPreset, secretPreset };
}

/** Its own code, so a sale page can offer the box that confirms it. */
export class BelowMinimumPriceError extends ValidationError {
  constructor() {
    super('Confirm that you want to sell below the minimum price / أكّد البيع بأقل من الحد الأدنى');
    this.code = 'BELOW_MINIMUM_PRICE';
  }
}

export interface PricedLine {
  productId?: string | null;
  quantity: number;
  unitPrice: string;
  discountAmount?: string | null;
}

export interface BelowFloorLine {
  productId: string;
  productName: string;
  /** Quoted unit price after discount, as typed (product's VAT basis). */
  effectiveUnitPrice: string;
  /** Both compared without VAT. */
  effectiveUnitPriceExVat: string;
  floorExVat: string;
  floorSource: PriceFloorSource;
  priceIncludesVat: boolean;
}

export function effectiveUnitPrice(line: PricedLine): Decimal {
  const gross = new Decimal(line.unitPrice).times(line.quantity);
  const net = gross.minus(new Decimal(line.discountAmount ?? '0'));
  return net.dividedBy(line.quantity);
}

/**
 * Finds the product lines priced below their floor. A non-admin is refused
 * outright; an admin must confirm it, and the caller writes the returned
 * lines into the order's audit row.
 */
export async function checkPriceFloors(
  lines: PricedLine[],
  user: SalesMutationUser,
  confirmed: boolean,
  effectiveOn: Date,
  tx: Prisma.TransactionClient
): Promise<BelowFloorLine[]> {
  const productIds = [...new Set(lines.map((line) => line.productId).filter((id): id is string => Boolean(id)))];
  if (!productIds.length) return [];
  const [products, context] = await Promise.all([
    tx.product.findMany({ where: { id: { in: productIds } }, include: { pricingPreset: true } }),
    loadPricingContext(tx),
  ]);
  const byId = new Map(products.map((product) => [product.id, product]));
  const below: BelowFloorLine[] = [];
  for (const line of lines) {
    if (!line.productId) continue;
    const product = byId.get(line.productId);
    if (!product) continue;
    const floor = resolvePriceFloor(product, context);
    if (!floor) continue;
    const price = effectiveUnitPrice(line);
    const rate = product.priceIncludesVat
      ? (await TaxRepository.requireEffectiveProfile(product.taxProfileId, effectiveOn, tx)).taxRate.ratePercent
      : new Decimal(0);
    const priceExVat = toExVat(price, product.priceIncludesVat, rate);
    const floorExVat = floor.basis === 'EX_VAT' ? floor.amount : toExVat(floor.amount, product.priceIncludesVat, rate);
    if (priceExVat.lessThan(floorExVat)) {
      const money = (value: Decimal) => moneyToApiString(value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP), product.priceCurrency);
      below.push({
        productId: product.id,
        productName: product.name,
        effectiveUnitPrice: money(price),
        effectiveUnitPriceExVat: money(priceExVat),
        floorExVat: money(floorExVat),
        floorSource: floor.source,
        priceIncludesVat: product.priceIncludesVat,
      });
    }
  }
  if (!below.length) return [];
  if (user.role !== Role.ADMIN) {
    // The floor itself is never revealed: cost is hidden from employees.
    throw new AuthorizationError(
      `The price of ${below.map((line) => line.productName).join(', ')} is below the minimum allowed. Ask an admin. / السعر أقل من الحد الأدنى المسموح. راجع المسؤول.`
    );
  }
  if (!confirmed) {
    throw new BelowMinimumPriceError();
  }
  return below;
}
