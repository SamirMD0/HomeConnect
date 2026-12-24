export type PrepaidStatus = 'PENDING' | 'DELIVERED' | 'CANCELLED';

export interface PrepaidCustomer {
  id: string;
  name: string;
  phone: string;
}

export interface PrepaidUser {
  id: string;
  name: string;
  username: string;
}

export type PrepaidPaymentMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'OTHER';

/** One prepaid bill paid towards an item. A purchase normally has several. */
export interface PrepaidPayment {
  id: string;
  paymentId: string;
  amount: string;
  paymentDate: string;
  paymentMethod: PrepaidPaymentMethod;
  /** Receipt or bill number, when one was recorded. */
  reference: string | null;
  notes: string | null;
  recordedBy: PrepaidUser | null;
  /** Kept in history, excluded from the balance. */
  isVoided: boolean;
  createdAt: string;
}

export interface PrepaidPurchase {
  branchId?: string;
  id: string;
  debtId: string;
  customer: PrepaidCustomer;
  itemName: string;
  fullAmount: string;
  amountPaid: string;
  /** Negative while awaiting delivery: the cash the business is holding. */
  adminDebt: string;
  remainingToCollect: string;
  dueDate: string;
  isFullyPaid: boolean;
  status: PrepaidStatus;
  notes: string | null;
  deliveredAt: string | null;
  deliveryNotes: string | null;
  deliveredBy: PrepaidUser | null;
  remainderDebtId: string | null;
  remainderInstallmentPlanId: string | null;
  createdBy: PrepaidUser | null;
  /** Every bill paid towards this item, oldest first. */
  payments: PrepaidPayment[];
  /** Bills that still count towards the balance. */
  paymentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PrepaidDetailResponse {
  success: boolean;
  data: PrepaidPurchase;
}

export interface DeliverPrepaidPayload {
  remainderDueDate?: string | null;
  deliveryNotes?: string | null;
}

export type ConvertPrepaidPayload =
  | { mode: 'DEBT'; dueDate: string }
  | { mode: 'INSTALLMENT'; startDate: string; installmentCount: number; frequency: 'MONTHLY' | 'WEEKLY' };

export interface RevertPrepaidDeliveryPayload {
  reason: string;
}
