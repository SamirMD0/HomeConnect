/**
 * The account's own role, for rights that differ between staff and accountants.
 * Data scope stays on the pairing's `role` (ADMIN or EMPLOYEE). A pairing saved
 * before `accountRole` existed falls back to it.
 */
export const accountRole = (pairing: { role: string; accountRole?: string } | null | undefined) =>
  pairing?.accountRole ?? pairing?.role;
/** The PC's rule (new-sale.service.ts, DEBT_ROLES): invoices with a debt or part payment. */
export const mayInvoice = (role: string | null | undefined) => role === 'ADMIN' || role === 'ACCOUNTANT';
