/**
 * This app no longer asks for a reason. A shop PC that has not been updated
 * still does: say that plainly instead of showing its validation text.
 */
export const OLDER_PC_MESSAGE = 'The shop PC has an older version that still needs a note here. Update the shop PC, or type a note and send it again.';

const WANTS_A_NOTE = /Validation failed:.*\b\w*[Rr]eason:|\breason\b[^.]*\brequired\b|\bgive a reason\b|\benter (a|the) [a-z ]*reason\b/i;
/** What an older PC answers when it cannot read a queued action at all. */
const UNREADABLE = 'The queued action has invalid fields or is missing its target.';
/** The queued actions that used to carry a reason. */
const HAD_A_REASON = new Set(['treasury_handover.reject', 'stock_transfer.cancel', 'stock_transfer.receive', 'sales_return.create',
  'sales_return.review', 'sales_return.reverse', 'stock_exception.report', 'product.pricing', 'stock_movement.create']);

export function explainOlderPc(message: string, payload?: Record<string, unknown>, type?: string): string {
  // About the date, not a missing note, whichever version says it.
  if (message.startsWith('Return window expired')) return message;
  if (WANTS_A_NOTE.test(message)) return OLDER_PC_MESSAGE;
  const blank = !String(payload?.reason ?? payload?.shortReason ?? '').trim();
  return message === UNREADABLE && type !== undefined && HAD_A_REASON.has(type) && blank ? OLDER_PC_MESSAGE : message;
}
