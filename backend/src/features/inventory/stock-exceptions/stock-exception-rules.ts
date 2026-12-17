import { AppError, AuthorizationError, ValidationError } from '../../../lib/errors';

/** M9 stock exceptions: the rules, kept free of the database so they are easy to test. */
export const STOCK_EXCEPTION_KINDS = ['MISSING', 'NOT_SELLABLE'] as const;
export type StockExceptionKind = (typeof STOCK_EXCEPTION_KINDS)[number];

export const MISSING_STATUSES = ['OPEN', 'CLOSED'] as const;
export const NOT_SELLABLE_OPEN = ['WAITING_REPAIR', 'SENT_TO_SUPPLIER'] as const;
export const NOT_SELLABLE_CLOSED = ['BACK_TO_STOCK', 'WRITTEN_OFF'] as const;
export const NOT_SELLABLE_STATUSES = [...NOT_SELLABLE_OPEN, ...NOT_SELLABLE_CLOSED] as const;
export type NotSellableStatus = (typeof NOT_SELLABLE_STATUSES)[number];

export const CLOSE_REASONS = ['FOUND', 'SALE', 'LOST'] as const;
export type MissingCloseReason = (typeof CLOSE_REASONS)[number];

/** An open Missing entry older than this shows red on the admin dashboard. */
export const MISSING_OVERDUE_DAYS = 7;
export const DAY_MS = 86_400_000;

export const STOCK_EXCEPTION_REFERENCE = 'STOCK_EXCEPTION';

export function isClosedStatus(status: string): boolean {
  return status === 'CLOSED' || (NOT_SELLABLE_CLOSED as readonly string[]).includes(status);
}

export function isOverdue(entry: { kind: string; status: string; reportedAt: Date }, now = new Date()): boolean {
  return entry.kind === 'MISSING' && entry.status === 'OPEN' && now.getTime() - entry.reportedAt.getTime() > MISSING_OVERDUE_DAYS * DAY_MS;
}

export function ageDays(reportedAt: Date, now = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - reportedAt.getTime()) / DAY_MS));
}

/** Who may report: any signed-in shop role, for a branch they can reach (checked separately). */
export function assertReporter(role: string): void {
  if (!['ADMIN', 'ACCOUNTANT', 'EMPLOYEE'].includes(role)) throw new AuthorizationError('This account cannot report stock exceptions');
}

/**
 * A Not sellable entry moves between its open statuses freely and ends back in
 * stock or written off. Accountants and admins move it; a write-off posts a
 * stock loss, which only an admin records (the DAMAGE_LOSS rule).
 */
export function assertNotSellableMove(role: string, from: string, to: string): void {
  if (role !== 'ADMIN' && role !== 'ACCOUNTANT') throw new AuthorizationError('Only an accountant or an admin changes a Not sellable entry');
  if (!(NOT_SELLABLE_STATUSES as readonly string[]).includes(to)) throw new ValidationError('Unknown Not sellable status');
  if (isClosedStatus(from)) throw new AppError('This entry is already closed / هذا السجل مغلق', 409, 'STOCK_EXCEPTION_CLOSED');
  if (to === 'WRITTEN_OFF' && role !== 'ADMIN') throw new AuthorizationError('Only an admin writes stock off');
}

/** Only an admin closes a Missing entry, always with one of the three reasons. */
export function assertMissingClose(role: string, status: string, reason: string): void {
  if (role !== 'ADMIN') throw new AuthorizationError('Only an admin closes a Missing entry');
  if (!(CLOSE_REASONS as readonly string[]).includes(reason)) throw new ValidationError('Choose found, it was a sale, or lost');
  if (status !== 'OPEN') throw new AppError('This entry is already closed / هذا السجل مغلق', 409, 'STOCK_EXCEPTION_CLOSED');
}

export const KIND_LABEL: Record<StockExceptionKind, string> = { MISSING: 'Missing – to check', NOT_SELLABLE: 'Not sellable' };
export const STATUS_LABEL: Record<string, string> = {
  OPEN: 'Open', CLOSED: 'Closed', WAITING_REPAIR: 'Waiting for repair', SENT_TO_SUPPLIER: 'Sent to supplier',
  BACK_TO_STOCK: 'Back to stock', WRITTEN_OFF: 'Written off',
};
export const CLOSE_REASON_LABEL: Record<MissingCloseReason, string> = { FOUND: 'Found', SALE: 'It was a sale', LOST: 'Lost' };
