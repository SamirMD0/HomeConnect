/**
 * Records the relay sends only to administrators' phones, whatever minRole the
 * PC put on them (a second guard; the PC already marks them ADMIN).
 * - report, user: as before.
 * - cheque: the PC shows its cheque register to administrators only (M2).
 * - treasury_summary, owner_today: the owner's money view (box balances,
 *   cheques due, staff holding cash, today's sales and profit).
 * - sales_return_request_all, approvals: every return request and the approvals figure (M5). The PC's request
 *   list shows staff only their own requests, so the all-requests copy is for administrators.
 */
export const ADMIN_ONLY_ENTITIES: readonly string[] = ['report', 'user', 'cheque', 'treasury_summary', 'owner_today', 'sales_return_request_all', 'approvals'];
export const isAdminOnlyEntity = (entity: string) => ADMIN_ONLY_ENTITIES.includes(entity);
