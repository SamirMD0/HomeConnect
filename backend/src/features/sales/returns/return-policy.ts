import { Role, SalesReturnStockDisposition } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

/** An accountant may post a return up to this many calendar days after delivery. */
export const ACCOUNTANT_RETURN_DAYS = 2;

export type ReturnApprovalReason =
  | 'EMPLOYEE'
  | 'NO_DELIVERY_DATE'
  | 'AFTER_TWO_DAYS'
  | 'WINDOW_EXPIRED'
  | 'DAMAGED_OR_QUARANTINE'
  | 'OVER_RETURN_LIMIT'
  | 'OVER_DAILY_LIMIT';

export interface ReturnPolicyInput {
  role: Role;
  /** Business dates, YYYY-MM-DD. The delivery day is day 0. */
  returnDate: string;
  deliveredOn: string | null;
  windowExpired: boolean;
  dispositions: SalesReturnStockDisposition[];
  /** USD at the sale's own exchange rate. */
  baseTotal: Decimal;
  basePostedToday: Decimal;
  returnLimit: Decimal;
  dailyLimit: Decimal;
}

/**
 * Why a return cannot post now and must wait for an admin; empty means it
 * posts. Assessment section 12.1 and 12.2. An admin always posts.
 */
export function returnApprovalReasons(input: ReturnPolicyInput): ReturnApprovalReason[] {
  if (input.role === Role.ADMIN) return [];
  const reasons: ReturnApprovalReason[] = [];
  if (input.role !== Role.ACCOUNTANT) reasons.push('EMPLOYEE');
  if (input.deliveredOn === null) reasons.push('NO_DELIVERY_DATE');
  else if (daysBetween(input.deliveredOn, input.returnDate) > ACCOUNTANT_RETURN_DAYS) reasons.push('AFTER_TWO_DAYS');
  if (input.windowExpired) reasons.push('WINDOW_EXPIRED');
  if (input.dispositions.some((disposition) => disposition !== SalesReturnStockDisposition.SELLABLE)) {
    reasons.push('DAMAGED_OR_QUARANTINE');
  }
  if (input.baseTotal.greaterThan(input.returnLimit)) reasons.push('OVER_RETURN_LIMIT');
  if (input.basePostedToday.plus(input.baseTotal).greaterThan(input.dailyLimit)) reasons.push('OVER_DAILY_LIMIT');
  return reasons;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The reasons in words, as the phone shows them. The PC's policy above stays the only place that decides. */
const APPROVAL_WORDS: Record<ReturnApprovalReason, string> = {
  EMPLOYEE: 'Staff returns need an admin to approve them',
  NO_DELIVERY_DATE: 'The sale has no delivery date',
  AFTER_TWO_DAYS: `More than ${ACCOUNTANT_RETURN_DAYS} days after delivery`,
  WINDOW_EXPIRED: 'The return window has passed',
  DAMAGED_OR_QUARANTINE: 'Damaged or quarantined goods',
  OVER_RETURN_LIMIT: 'Above the accountant return limit',
  OVER_DAILY_LIMIT: 'Above the accountant daily return limit',
};
export const approvalReasonWords = (code: string) => APPROVAL_WORDS[code as ReturnApprovalReason] ?? code;
