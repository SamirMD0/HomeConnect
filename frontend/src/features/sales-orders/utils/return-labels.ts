import type { ReturnApprovalReason, SalesReturnRefundMethod, SalesReturnStockDisposition } from '../types/sales-orders.types';

export const APPROVAL_REASON_LABELS: Record<ReturnApprovalReason, string> = {
  EMPLOYEE: 'Employee return / مرتجع موظف',
  NO_DELIVERY_DATE: 'No delivery date / بدون تاريخ تسليم',
  AFTER_TWO_DAYS: 'More than 2 days after delivery / بعد أكثر من يومين',
  WINDOW_EXPIRED: 'Return window is over / انتهت المهلة',
  DAMAGED_OR_QUARANTINE: 'Damaged or under check / تالف أو قيد الفحص',
  OVER_RETURN_LIMIT: 'Above the per-return limit / فوق حد المرتجع',
  OVER_DAILY_LIMIT: 'Above the daily limit / فوق الحد اليومي',
};
export const REFUND_LABELS: Record<SalesReturnRefundMethod, string> = {
  NONE: 'Applied to balance / حسم من الرصيد', CASH_OUT: 'Cash / نقداً', STORE_CREDIT: 'Store credit / رصيد',
};
export const DISPOSITION_LABELS: Record<SalesReturnStockDisposition, string> = {
  SELLABLE: 'Sellable / صالح للبيع', DAMAGED: 'Damaged / تالف', QUARANTINE: 'Quarantine / قيد الفحص',
};

/** A saved moment as the shop's clock showed it, whatever the computer is set to. */
export function shopDateTime(value: string | null): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Beirut', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value));
}
