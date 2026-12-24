import type { DepositRow } from '@shared/deposits';
import { cleanAmount, type Currency, type TreasuryBox } from '../funds/funds-model';
import { unfinished, type OutboxRow } from '../offline/outbox';

/** Deposits on the phone, as plain data so it can be tested. The PC decides what each row allows and checks every action. */
export type DepositRowAction = 'use' | 'remove' | 'cancel' | 'deliver' | 'convert';

/**
 * What a row offers. A saved copy carries an admin's `can`, so removing and refunding are
 * narrowed to admins here. Old prepaid deliveries are recorded on the PC, over the shop Wi-Fi.
 */
export function rowActions(row: DepositRow, context: { admin: boolean; cloud: boolean; busy: boolean }): DepositRowAction[] {
  if (context.busy) return [];
  const admin = context.admin, onWifi = admin && !context.cloud;
  return [
    ...(row.can.useOnInvoice ? ['use' as const] : []),
    ...(onWifi && row.can.deliver ? ['deliver' as const] : []),
    ...(onWifi && row.can.convert ? ['convert' as const] : []),
    ...(admin && row.can.removeFromInvoice ? ['remove' as const] : []),
    ...(admin && row.can.cancel ? ['cancel' as const] : []),
  ];
}

/** Deposits an unfinished action already uses, removes or refunds: the saved row is out of date until the PC answers. */
export function busyDeposits(rows: Pick<OutboxRow, 'type' | 'payload' | 'local_status'>[]): Set<string> {
  const busy = new Set<string>();
  for (const row of rows) {
    const sale = row.type === 'sales_order.new_sale';
    if (!unfinished(row as OutboxRow) || !(sale || ['deposit.use', 'deposit.release', 'deposit.cancel', 'deposit.cancel_old'].includes(row.type))) continue;
    const payload = JSON.parse(row.payload) as { depositId?: string; prepaidId?: string; deposits?: { advanceId: string }[] };
    for (const id of sale ? (payload.deposits ?? []).map((deposit) => deposit.advanceId) : [payload.depositId ?? payload.prepaidId]) if (id) busy.add(id);
  }
  return busy;
}

/** Boxes a refund can be paid from: this branch and currency, and no one else's own cash. */
export function refundBoxes(boxes: TreasuryBox[], context: { branchId: string; userId: string; currency: Currency }): TreasuryBox[] {
  return boxes
    .filter((box) => box.isActive && box.branchId === context.branchId && box.currency === context.currency && (box.kind !== 'CUSTODY' || box.ownerUserId === context.userId))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type DepositMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'OTHER';
export interface DepositForm {
  customerId: string | null; invoiceId: string | null; amount: string; currency: Currency; method: DepositMethod; boxId: string | null; note: string;
  /** Shown to an admin only; staff money is dated the day it reaches the PC. */
  date: string;
}

export function depositPayload(form: DepositForm, admin: boolean) {
  if (!form.customerId) throw new Error('Choose the customer.');
  const amount = /^0*(?:\.0*)?$/.test(form.amount.trim()) ? null : cleanAmount(form.amount);
  if (!amount) throw new Error('Enter the deposit amount.');
  const note = form.note.trim();
  return {
    customerId: form.customerId, amount, currency: form.currency, paymentMethod: form.method,
    ...(form.boxId ? { boxId: form.boxId } : {}), ...(form.invoiceId ? { salesOrderId: form.invoiceId } : {}),
    ...(note ? { note } : {}), ...(admin && form.date ? { businessDate: form.date } : {}),
  };
}
