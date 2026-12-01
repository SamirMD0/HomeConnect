import { PricingPreset, Prisma, Role } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { AuthorizationError, ValidationError } from '../../../lib/errors';
import { moneyToApiString } from '../../financial/domain/money';
import { ProductPricingRecord, resolveLabelSecretPrice, resolveProductPricing } from '../../pricing/calculator/pricing-resolution';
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
 * The floor is compared with the quoted unit price after the line discount,
 * in the product's own currency (sale and product currencies always match).
 */
export type PriceFloorSource = 'LABEL_HIDDEN_PRICE' | 'COST_PRICE';
export interface PriceFloor { amount: Decimal; source: PriceFloorSource }

export interface PricingContext {
  defaultPreset: PricingPreset | null;
  secretPreset: PricingPreset | null;
}

export function resolvePriceFloor(product: ProductPricingRecord, context: PricingContext): PriceFloor | null {
  if (!product.costPrice) return null;
  const publicPricing = resolveProductPricing(product, context.defaultPreset);
  const secret = resolveLabelSecretPrice(product, context.secretPreset, publicPricing);
  if (secret.hiddenPrice) return { amount: new Decimal(secret.hiddenPrice), source: 'LABEL_HIDDEN_PRICE' };
  return { amount: new Decimal(product.costPrice.toString()), source: 'COST_PRICE' };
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

export interface PricedLine {
  productId?: string | null;
  quantity: number;
  unitPrice: string;
  discountAmount?: string | null;
}

export interface BelowFloorLine {
  productId: string;
  productName: string;
  effectiveUnitPrice: string;
  floor: string;
  floorSource: PriceFloorSource;
}

export function effectiveUnitPrice(line: PricedLine): Decimal {
  const gross = new Decimal(line.unitPrice).times(line.quantity);
  const net = gross.minus(new Decimal(line.discountAmount ?? '0'));
  return net.dividedBy(line.quantity);
}

/**
 * Finds the product lines priced below their floor. A non-admin is refused
 * outright; an admin must give a reason, and the caller writes the returned
 * lines into the order's audit row.
 */
export async function checkPriceFloors(
  lines: PricedLine[],
  user: SalesMutationUser,
  overrideReason: string | null | undefined,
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
    if (price.lessThan(floor.amount)) {
      below.push({
        productId: product.id,
        productName: product.name,
        effectiveUnitPrice: moneyToApiString(price.toDecimalPlaces(2, Decimal.ROUND_HALF_UP), product.priceCurrency),
        floor: moneyToApiString(floor.amount, product.priceCurrency),
        floorSource: floor.source,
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
  if (!overrideReason || overrideReason.trim().length < 5) {
    throw new ValidationError('A reason is required to sell below the minimum price / يلزم ذكر سبب للبيع بأقل من الحد الأدنى');
  }
  return below;
}
