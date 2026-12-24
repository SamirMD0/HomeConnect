/**
 * Which features this phone can use now, by connection mode and role. Owner rule
 * (2026-12-17): never show a launcher or button whose screen would only say it is
 * unavailable. The Home grid, every entry button and the screens' own guards all ask
 * this one helper, so an entry is shown exactly when its screen works.
 */
export type AvailabilityMode = 'cloud' | 'lan';
export type GatedFeature =
  /** Repairs, new repair, warranty: outbox actions, so cloud-paired phones only. */
  | 'repairs'
  /** Take a customer payment: the outbox on cloud phones; the LAN screen is not built. */
  | 'customerPayment'
  /** Deposits: saved records and the outbox away, the PC itself on the shop Wi-Fi. */
  | 'deposits'
  /** Stock count: admin only on the PC, and a direct PC write (shop Wi-Fi). */
  | 'count'
  /** Receive goods, adjust stock, supplier invoice, new prepaid: direct PC writes (shop Wi-Fi). */
  | 'receive' | 'adjust' | 'supplierInvoice' | 'prepaidNew'
  /** Statements, prepaid list and supplier purchases: read on the PC (shop Wi-Fi). */
  | 'statement' | 'prepaidList' | 'supplierPurchases';

const CLOUD_ONLY = new Set<GatedFeature>(['repairs', 'customerPayment']);
const EVERYWHERE = new Set<GatedFeature>(['deposits']);
const ADMIN_ONLY = new Set<GatedFeature>(['count']);

export function featureAvailable(feature: GatedFeature, context: { mode: AvailabilityMode | string; role?: string | null }): boolean {
  const cloud = context.mode === 'cloud';
  if (ADMIN_ONLY.has(feature) && context.role !== 'ADMIN') return false;
  if (EVERYWHERE.has(feature)) return true;
  return CLOUD_ONLY.has(feature) ? cloud : !cloud;
}

/** What a guarded screen says if it is opened anyway (a stale link or notification). */
export function unavailableMessage(feature: GatedFeature, mode: AvailabilityMode | string): string {
  if (CLOUD_ONLY.has(feature)) return mode === 'cloud' ? 'Not available for this account.' : 'Pair this phone with the cloud to use this.';
  return mode === 'cloud' ? 'Available on the shop Wi-Fi.' : 'Not available for this account.';
}
