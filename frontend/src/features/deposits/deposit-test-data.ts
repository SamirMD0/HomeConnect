import type { DepositPage, DepositRow } from './deposits.types';

/** Shared by the deposit screens' tests. */
export const noActions: DepositRow['can'] = { useOnInvoice: false, removeFromInvoice: false, cancel: false, deliver: false, convert: false };

export const depositRow = (patch: Partial<DepositRow> = {}): DepositRow => ({
  kind: 'DEPOSIT', id: 'd1', branchId: 'b1', customer: { id: 'c1', name: 'Rami Haddad', phone: '70123456' },
  invoice: null, amount: '200.00', left: '200.00', free: '200.00', currency: 'USD', date: '2026-12-24', status: 'HELD',
  imported: false, refund: { USD: '200.00' }, can: noActions, ...patch,
});

export const depositPage = (items: DepositRow[] = [], patch: Partial<DepositPage> = {}): DepositPage => ({
  items, summary: { held: { USD: '300.00', LBP: '895000' }, count: 3 },
  pagination: { page: 1, pageSize: 25, total: items.length, totalPages: items.length ? 1 : 0 }, ...patch,
});
