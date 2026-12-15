/** Owner rule: only administrators and accountants add products to the catalogue. */
export const canCreateProducts = (role: string | null | undefined) => role === 'ADMIN' || role === 'ACCOUNTANT';
