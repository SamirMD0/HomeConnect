export const COLLECTIONS_CONFIG = {
  dueSoonDays: 3,
  retryDays: 2,
  recontactDays: 7,
  unreachableMisses: 3,
  scoreMonths: 12,
  /** Settled promises are re-checked this long, so a late payment void or correction still updates them. */
  refreshResolvedDays: 60,
  reliableMinimumPromises: 3,
  reliablePercent: 80,
} as const;
