/**
 * A typed reason is never required (docs/dream-erp-plan/RESTRICTIONS.md). History,
 * audits and the database checks still need words, so a blank one is stored as a
 * short plain sentence saying what happened. Every automatic sentence lives here.
 */
import { z } from 'zod';

export const AUTO_NOTE = {
  /** For text appended after a sentence that already says what happened. */
  none: 'No note added',
  stockChange: 'Stock changed',
  openingCount: 'Opening count confirmed',
  unassignedStock: 'Unassigned stock handled',
  receivingEdited: 'Receiving details corrected',
  receivingVoided: 'Receiving cancelled',
  reportedMissing: 'Reported missing',
  reportedNotSellable: 'Reported not sellable',
  receivedShort: 'Received short',
  transferCancelled: 'Transfer cancelled',
  goodsReturned: 'Goods returned',
  lateReturn: 'Late return allowed by admin',
  returnRejected: 'Return request rejected',
  returnReversed: 'Return reversed',
  cashNotRecovered: 'Refund cash not recovered',
  damagedRecovered: 'Damaged return put back in stock',
  orderLinkRemoved: 'Money link removed from order',
  orderRestored: 'Order restored',
  orderPaymentChanged: 'Order payment changed',
  orderStockReturned: 'Stock returned from order',
  adminOverride: 'Override confirmed by admin',
  creditLimitOverride: 'Credit limit override confirmed by admin',
  billTotalByHand: 'Bill total set by hand',
  brandsTidied: 'Brand names tidied',
  priceChanged: 'Price changed',
  pricingPreset: 'Pricing preset changed',
  boxAdjusted: 'Cash box adjusted',
  handoverRejected: 'Handover rejected',
  depositRefunded: 'Deposit refunded',
  shortageWrittenOff: 'Staff shortage written off',
  expenseRecorded: 'Expense recorded',
  expenseReversed: 'Expense reversed',
  chequeBounced: 'Cheque bounced',
  chequeReturned: 'Cheque returned to customer',
  chequeCancelled: 'Cheque cancelled',
  chequeRepeated: 'Repeat cheque number confirmed',
  exchangeRecorded: 'Currency exchanged',
  exchangeReversed: 'Currency exchange reversed',
  journalRecorded: 'Manual journal',
  journalReversed: 'Journal reversed',
  monthReopened: 'Month reopened',
  reviewAccepted: 'Accepted with no ledger effect',
} as const;

/** What was typed, trimmed, or the automatic sentence. */
export const noteOr = (typed: string | null | undefined, automatic: string): string => typed?.trim() || automatic;

const PLAIN = z.string().trim().max(1000);

/** A request field that always ends up with words in it. `typed` carries the length limit. */
export const noteSchema = (automatic: string, typed: z.ZodType<string, string> = PLAIN) =>
  typed.nullish().transform((value) => noteOr(value, automatic));

/**
 * A note with its own fallback further on: blank and null become missing, so a
 * retry that sends "" fingerprints the same as one that sends nothing.
 */
export const optionalNote = (typed: z.ZodType<string, string> = PLAIN) =>
  typed.nullish().transform((value): string | undefined => value?.trim() || undefined).optional();

/** The same, for a field whose service type also allows null. */
export const nullableNote = (typed: z.ZodType<string, string> = PLAIN) =>
  typed.nullish().transform((value): string | null | undefined => (value === null ? null : value?.trim() || undefined)).optional();
