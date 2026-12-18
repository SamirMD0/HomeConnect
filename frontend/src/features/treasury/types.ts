export type Currency = 'USD' | 'LBP';
export interface Person {
  fullName: string;
  username?: string;
}
export interface Destination {
  id: string;
  name: string;
  kind: 'CUSTODY' | 'BRANCH_CASH' | 'BANK' | 'CHEQUE_WALLET';
  currency: Currency;
  branchId: string;
  ownerUserId: string | null;
}
export interface CashBox extends Destination {
  chequesWrittenNotCleared?: string;
  unassignedChequesWrittenNotCleared?: string;
  expectedBankBalanceAfterAssignedCheques?: string;
  isActive: boolean;
  allowNegative: boolean;
  openedAt: string | null;
  closedThrough: string | null;
  version: number;
  balance: string;
  reservedAmount: string;
  spendableBalance: string;
  notCountedYet: boolean;
  branch: { id: string; name: string; code: string };
  ownerUser: Person | null;
  keepers: Array<{ userId: string; user: Person }>;
}
export interface Voucher {
  id: string;
  number: string;
  type: string;
  status: string;
  businessDate: string;
  currency: Currency;
  amount: string;
  baseUsd: string;
  exchangeRate: string;
  branch: { name: string; code: string };
  createdBy: Person;
  confirmedBy: Person | null;
  rejectedBy: Person | null;
  createdAt: string;
  confirmedAt: string | null;
  rejectedAt: string | null;
  reason: string | null;
  rejectReason: string | null;
  sourceType: string;
  sourceId: string;
  canDecide: boolean;
  fromBox: (Pick<Destination, 'name' | 'kind' | 'currency'> & { id: string | null }) | null;
  toBox: (Pick<Destination, 'name' | 'kind' | 'currency'> & { id: string | null }) | null;
}
export interface Statement {
  box: CashBox;
  openingBalance: string;
  closingBalance: string;
  pageOpeningBalance: string;
  total: number;
  page: number;
  pageSize: number;
  entries: Array<{
    id: string;
    businessDate: string;
    amount: string;
    runningBalance: string;
    voucher: {
      canView?: boolean;
      id: string;
      number: string;
      type: string;
      status: string;
      reason: string | null;
      createdBy: Person;
    };
  }>;
}
export interface ClosePreview {
  box: CashBox;
  openingBalance: string;
  dayMovement: string;
  expectedBalance: string;
  currentBalance: string;
  ledgerBalance: string;
  reservedAmount: string;
}
export interface DailyClose {
  id: string;
  boxId: string;
  businessDate: string;
  currency: Currency;
  openingBalance: string;
  expectedBalance: string;
  countedBalance: string;
  difference: string;
  reason: string | null;
  closedBy: Person;
  box: { name: string };
  adjustmentVoucherId: string | null;
}
export interface Shortage {
  id: string;
  user: Person;
  branch: { name: string };
  currency: Currency;
  amount: string;
  source: string;
  reason: string;
  writeOff?: { businessDate: string; reason: string; baseUsd: string } | null;
  settledAt: string | null;
  settledVoucherId: string | null;
  createdAt: string;
}
export interface Badges {
  chequesDueSoon?: number;
  chequesOverdue?: number;
  total: number;
  pendingHandovers: number;
  unclosedDays: number;
  unclosed: UnclosedDay[];
  uncounted?: UncountedBox[];
}
/** Money moved in it, but nobody has done its first count (admins only). */
export interface UncountedBox {
  boxId: string;
  boxName: string;
  branchName: string;
  ownerName: string | null;
}
/** A past day money moved in a box and nobody closed it yet (admins only). */
export interface UnclosedDay {
  boxId: string;
  boxName: string;
  businessDate: string;
  /** Earlier days that ended below zero; they close together with this one. */
  belowZeroDays?: string[];
  boxKind?: Destination['kind'];
  currency?: Currency;
  branchId?: string;
  branchName?: string;
  ownerName?: string | null;
  openingBalance?: string;
  moneyIn?: string;
  moneyOut?: string;
  expectedBalance?: string;
  movements?: number;
  /** The oldest unclosed day of its box: the one to close next. */
  closableNow?: boolean;
}
export interface Balances {
  boxes: CashBox[];
  nativeTotals: Record<Currency, string>;
  usdTotalAtTodaysRate: string | null;
  todayUsdLbpRate: string | null;
  valuationDate: string;
  rateMissing: boolean;
}
export interface Movements {
  groups: Array<{
    type: string;
    currency: Currency;
    moneyIn: string;
    moneyOut: string;
    net: string;
    snapshotNetUsd: string;
    voucherCount: number;
  }>;
}
export interface Reconciliation {
  trackedSourceCount: number;
  excludedSourceCount: number;
  unmatchedCount: number;
  documentNetUsd: string;
  trackedDocumentNetUsd: string;
  excludedDocumentNetUsd: string;
  treasurySourcePeriodNetUsd: string;
  timingDifferenceUsd: string;
  treasuryExternalPeriodNetUsd: string;
  otherReceiptsAndPaymentsUsd: string;
  openingNetUsd: string;
  adjustmentNetUsd: string;
  rows: Array<{
    sourceType: string;
    sourceId: string;
    businessDate: string;
    inDocumentPeriod: boolean;
    currency: Currency;
    amount: string;
    excludedReason: string | null;
    matched: boolean | null;
    voucherIds: string[];
    postingDates: string[];
  }>;
  missingSourceReferences: Array<{ voucherId: string; number: string }>;
}
