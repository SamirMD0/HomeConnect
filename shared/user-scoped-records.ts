/**
 * Records that belong to one user (M1 funds box). The relay sends them only to
 * that user's phones, never to another user's device, admin or not.
 * - treasury_voucher: the user's own funds box vouchers.
 * - my_cash: the user's custody balances figure, per branch.
 */
export const USER_SCOPED_ENTITIES: readonly string[] = ['treasury_voucher', 'my_cash'];
export const isUserScopedEntity = (entity: string) => USER_SCOPED_ENTITIES.includes(entity);
