export type Permission =
  | 'scan'
  | 'sell'
  | 'orders.create'
  | 'customers.create'
  | 'payments.create'
  | 'stock'
  | 'suppliers.read'
  | 'supplierBills.capture'
  | 'supplierInvoices.write'
  | 'supplierPayments.write'
  | 'settings.admin'
  | 'reports.read';
const adminOnly = new Set<Permission>([
  'supplierInvoices.write',
  'supplierPayments.write',
  'settings.admin',
  'reports.read',
]);
/** Mirrors desktop NAVIGATION.isItemVisible and requireSupplierAdmin. Unknown
 * roles (including future manager/cashier names) receive no admin write rights. */
export function can(permission: Permission, user: { role: string } | null | undefined): boolean {
  if (!user) return false;
  // Owner rule (2026-12-17): every staff member may add a customer (the PC's POST /customers has no role guard).
  if (permission === 'payments.create' || permission === 'customers.create') return ['ADMIN', 'EMPLOYEE', 'ACCOUNTANT'].includes(user.role);
  if (permission === 'orders.create')
    return ['ADMIN', 'EMPLOYEE', 'ACCOUNTANT'].includes(user.role);
  return !adminOnly.has(permission) || user.role === 'ADMIN';
}
