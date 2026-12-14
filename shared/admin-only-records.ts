/**
 * Records the relay sends only to administrators' phones, whatever minRole the
 * PC put on them (a second guard; the PC already marks them ADMIN).
 * - report, user: as before.
 * - cheque: the PC shows its cheque register to administrators only (M2).
 * - treasury_summary, owner_today: the owner's money view (box balances,
 *   cheques due, staff holding cash, today's sales and profit).
 */
export const ADMIN_ONLY_ENTITIES: readonly string[] = ['report', 'user', 'cheque', 'treasury_summary', 'owner_today'];
export const isAdminOnlyEntity = (entity: string) => ADMIN_ONLY_ENTITIES.includes(entity);
