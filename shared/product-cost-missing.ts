/**
 * "Cost missing": no valued stock movement ever gave the product a cost
 * (costBasis MISSING) and no saved cost price exists (null or 0). Admin-only:
 * the flag is listed with the hidden cost fields, so staff never receive it.
 */
export function isProductCostMissing(product: { costBasis?: string | null; costPrice?: { toString(): string } | string | number | null }): boolean {
  const basis = product.costBasis ?? 'MISSING';
  const price = product.costPrice == null ? 0 : Number(product.costPrice.toString());
  return basis === 'MISSING' && !(Number.isFinite(price) && price > 0);
}

/** Removes the flag at every depth, for a relay that does not yet project it per role. */
export function withoutCostMissingFlag<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutCostMissingFlag) as T;
  if (!value || typeof value !== 'object') return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'costMissing')
    .map(([key, child]) => [key, withoutCostMissingFlag(child)])) as T;
}
