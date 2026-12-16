/**
 * Records that belong to one user (M1 funds box). The relay sends them only to
 * that user's phones, never to another user's device, admin or not.
 * - treasury_voucher: the user's own funds box vouchers.
 * - my_cash: the user's custody balances figure, per branch.
 * - sales_return_request: the user's own return requests (M5); admins get every request as sales_return_request_all.
 * - print_job: the user's own card and label print requests (M6).
 * - notification: the user's own bell (M8): their actions' outcomes, approvals, payments, handovers.
 */
export const USER_SCOPED_ENTITIES: readonly string[] = ['treasury_voucher', 'my_cash', 'sales_return_request', 'print_job', 'notification'];
export const isUserScopedEntity = (entity: string) => USER_SCOPED_ENTITIES.includes(entity);
