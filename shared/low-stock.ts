/**
 * Low stock, decided in one place. A tracked product with an explicit limit
 * (including 0) uses it; one with no limit counts as low at this many units or
 * fewer. PC, phone, reports and dashboard all read this number.
 */
export const DEFAULT_LOW_STOCK_LIMIT = 2;

export const lowStockLimit = (threshold: number | null | undefined): number => threshold ?? DEFAULT_LOW_STOCK_LIMIT;
