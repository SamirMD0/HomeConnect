import { enqueueCloudAction } from '../offline/outbox-runtime';
import type { OutboxRow } from '../offline/outbox';
import { formatMoney } from '@shared/money-format';
import { confirmPayload, expensePhotoPayload, rejectPayload, type Currency, type ExpensePayload, type HandoverPayload } from './funds-model';

/**
 * Funds box actions go through the outbox. Each action id is the PC's request
 * id, so a resend never moves money twice. One submission key per form
 * submission keeps a crash between saving and the screen from queueing it twice.
 */
const money = (amount: string, currency: Currency) => formatMoney(amount, currency);

/** Some rows were queued before a later one failed: the screen shows those rows, not the form. */
export class PartialQueueError extends Error {
  constructor(message: string, readonly rows: OutboxRow[]) { super(message); }
}
const reason = (failure: unknown) => (failure instanceof Error ? failure.message : 'Could not save it.');

export async function queueHandovers(submissionKey: string, payloads: { currency: Currency; payload: HandoverPayload }[], toNames: Partial<Record<Currency, string>>) {
  const rows: OutboxRow[] = [];
  for (const { currency, payload } of payloads) {
    try {
      rows.push(await enqueueCloudAction({
        type: 'treasury_handover.create', submissionKey: `${submissionKey}:${currency}`, payload: { ...payload },
        summary: `Hand over · ${money(payload.amount, currency)} → ${toNames[currency] ?? 'branch box'}`,
      }));
    } catch (failure) {
      if (!rows.length) throw failure;
      throw new PartialQueueError(`The ${currency} handover was not saved: ${reason(failure)}`, rows);
    }
  }
  return rows;
}

/** The expense first; its receipt photo follows as a second action naming the expense's action id. */
export async function queueExpense(submissionKey: string, payload: ExpensePayload, categoryName: string, photoUri?: string | null) {
  const expense = await enqueueCloudAction({
    type: 'expense.create', submissionKey, payload: { ...payload },
    summary: `Expense · ${categoryName} · ${money(payload.amount, payload.currency)}`,
  });
  let photo: OutboxRow | null = null;
  if (photoUri) {
    try {
      photo = await enqueueCloudAction({
        type: 'expense.photo', submissionKey: `${submissionKey}:photo`, payload: expensePhotoPayload(expense.id),
        summary: `Expense receipt · ${categoryName}`, photo: { uri: photoUri, mime: 'image/jpeg' },
      });
    } catch (failure) {
      throw new PartialQueueError(`The expense is queued, but its receipt photo was not saved: ${reason(failure)}`, [expense]);
    }
  }
  return { expense, photo };
}

export function queueHandoverDecision(submissionKey: string, voucherId: string, decision: { confirm: true } | { reject: string }, label: string) {
  return 'confirm' in decision
    ? enqueueCloudAction({ type: 'treasury_handover.confirm', submissionKey, payload: confirmPayload(voucherId), summary: `Confirm handover · ${label}` })
    : enqueueCloudAction({ type: 'treasury_handover.reject', submissionKey, payload: rejectPayload(voucherId, decision.reject), summary: `Reject handover · ${label}` });
}
