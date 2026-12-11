import type { Currency, Prisma } from '@prisma/client';

export interface JournalLineInput {
  accountKey?: string; accountId?: string; branchId: string; side: 'DEBIT' | 'CREDIT';
  amountUsd: string; currency: Currency; nativeAmount: string; exchangeRate: string; description: string;
  customerId?: string | null; supplierId?: string | null; staffUserId?: string | null;
  cashBoxId?: string | null; chequeId?: string | null; productId?: string | null;
  location?: 'SHELF' | 'UNASSIGNED' | 'IN_TRANSIT' | null; transferId?: string | null;
  exactInventoryUsd?: string | null;
}
export interface ResolvedJournalLine extends JournalLineInput { accountId: string }
export interface CaptureInput {
  sourceType: string; sourceId: string; sourceEvent: string; captureKey: string;
  businessDate: string; createdById: string; memo: string; kind?: 'AUTO' | 'OPENING_CORRECTION' | 'MANUAL';
  lines: JournalLineInput[]; beforeLines?: JournalLineInput[];
  sourceSnapshot?: Prisma.InputJsonValue; diagnostics?: string[];
  /** Set by the sweep: rebuilt later from the current rows; failureId is the failed capture it replaces, if any. */
  recapturedLate?: { failureId: string | null };
}
export interface StoredAccountingSnapshot {
  version: 1; captureKey: string; memo: string; lines: ResolvedJournalLine[];
  beforeLines: ResolvedJournalLine[]; sourceSnapshot?: Prisma.InputJsonValue; diagnostics?: string[];
  recapturedLate?: { failureId: string | null };
}
export type PostResult = { status: 'OFF' | 'POSTED' | 'OPENING_ABSORBED' | 'NO_MONETARY_EFFECT'; entryIds: string[] };
