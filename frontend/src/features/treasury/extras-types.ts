import type { Currency } from './types';
export interface ExpenseCategory {
  id: string;
  nameEn: string;
  nameAr: string;
  kind: 'EXPENSE' | 'OWNER_WITHDRAWAL' | 'CAPITAL_IN';
  isActive: boolean;
}
export interface ExpenseRecord {
  id: string;
  branchId: string;
  businessDate: string;
  categoryId: string;
  categoryKind: ExpenseCategory['kind'];
  category: ExpenseCategory;
  amount: string;
  currency: Currency;
  exchangeRate: string;
  baseUsd: string;
  payee: string | null;
  note: string;
  reference: string | null;
  reversedAt: string | null;
  reversalReason: string | null;
  createdBy: { fullName: string };
  branch: { name: string };
  photo: { id: string; mime: string } | null;
  /** The box the money left or entered; answered for one record, not in a list. */
  boxId?: string | null;
}
/** One page of a list, as the server answers when asked for `page`. */
export interface Paged<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}
export interface ChequeDetails {
  number: string;
  bankName: string;
  partyName: string;
  issueDate: string;
  dueDate: string;
  duplicateReason?: string;
  /** The ticked box: this number and bank may repeat. */
  allowDuplicate?: boolean;
}
export interface ChequeRecord extends ChequeDetails {
  id: string;
  branchId: string;
  direction: 'IN' | 'OUT';
  status:
    | 'ON_HAND'
    | 'DEPOSITED'
    | 'CLEARED'
    | 'BOUNCED'
    | 'RETURNED_TO_CUSTOMER'
    | 'ISSUED'
    | 'CANCELLED';
  amount: string;
  currency: Currency;
  customerId: string | null;
  supplierId: string | null;
  bankBoxId: string | null;
  walletBoxId?: string | null;
  paymentId: string | null;
  depositVoucherId: string | null;
  clearingVoucherId: string | null;
  branch: { name: string };
  customer: { name: string } | null;
  supplier: { name: string } | null;
  history: Array<{
    id: string;
    toStatus: ChequeRecord['status'];
    businessDate: string;
    reason: string | null;
    changedBy: { fullName: string };
  }>;
  /** Which photo sides the PC holds (front, back); the images load on demand. */
  photos?: Array<{ side: 'FRONT' | 'BACK' }>;
  /** What a received cheque's bounce or return takes back; answered for one open cheque. */
  undo?: {
    owed: Array<{ label: string; amount: string; currency: Currency }>;
    deposit: { amount: string; currency: Currency } | null;
  } | null;
}
/** A line of the register: only what the list shows. */
export type ChequeRow = Pick<
  ChequeRecord,
  'id' | 'direction' | 'status' | 'number' | 'bankName' | 'partyName' | 'dueDate' | 'amount' | 'currency' | 'customer' | 'supplier'
>;
export interface CurrencyExchangeRecord {
  id: string;
  branchId: string;
  businessDate: string;
  fromCurrency: Currency;
  toCurrency: Currency;
  fromAmount: string;
  toAmount: string;
  fromBoxId: string;
  toBoxId: string;
  fromBox: { name: string };
  toBox: { name: string };
  rateUsed: string;
  officialRate: string;
  gainUsd: string;
  reason: string;
  reversedAt: string | null;
  reversalReason: string | null;
  createdBy: { fullName: string };
  vouchers: Array<{
    id: string;
    number: string;
    type: string;
    status: string;
    sourceDirection: string;
    amount: string;
    currency: Currency;
    businessDate: string;
  }>;
}
export interface AdvanceBalances {
  held: { USD: string; LBP: string };
  heldUsd: string;
  received: { USD: string; LBP: string };
  applied: { USD: string; LBP: string };
  refunded: { USD: string; LBP: string };
  advances: Array<{
    id: string;
    currency: Currency;
    amountReceived: string;
    heldAmount: string;
    businessDate: string;
    canRefund: boolean;
    payment: { id: string; paymentMethod: string; voidedAt: string | null } | null;
    applications: Array<{
      id: string;
      amount: string;
      advanceAmount: string;
      currency: Currency;
      businessDate: string;
      voidedAt: string | null;
    }>;
    refunds: Array<{ id: string; amount: string; businessDate: string; reason: string }>;
  }>;
}
export interface AdvanceTarget {
  kind: 'debt' | 'installment' | 'sale';
  id: string;
  label: string;
  currency: Currency;
  remainingAmount: string;
  /** The sale a debt or installment belongs to; a sale gives its own id. */
  salesOrderId: string | null;
}
