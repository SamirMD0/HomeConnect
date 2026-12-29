import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { AuthenticationError, ValidationError } from '../../lib/errors';
import { optionalNote } from '../../lib/automatic-notes';
import { requireCurrentAdmin } from '../../lib/admin-verification';
import { requireRole } from '../../middleware/role.middleware';
import { databaseUuidSchema } from '../../validators/database-uuid';
import { parseBusinessDate } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { catchUp, completeness, eventDetail, openingPreview, postOpening, updateAccountingSettings } from './opening.service';
import { sweepUncoveredChanges } from './capture-transaction';
import { acceptNoLedgerEffect, previewRebuild, rebuildAsShown } from './review-resolution';
import { closePeriod, listPeriods, periodDetail, reopenPeriod } from './period-close.service';
import { createManualJournal, reverseManualJournal } from './manual-journals';
import { balanceSheet, journalEntryDetail, journalReport, ledgerReport, partyStatement, profitAndLoss, reconciliation, traceEntry, trialBalance } from './reports.service';

type Tx = Prisma.TransactionClient;
export const accountingUuid = databaseUuidSchema();
export const accountingDate = z.string().refine(value => { try { parseBusinessDate(value); return true; } catch { return false; } }, 'Use a valid YYYY-MM-DD date');

/**
 * Every accounting endpoint is admin-only. The account is read again inside the
 * transaction (no password prompt), so a demoted or deactivated admin is refused.
 */
export function accountingEndpoint(action: string, operation: (req: Request, tx: Tx, userId: string) => Promise<unknown>, options: { status?: number; timeoutMs?: number } = {}): RequestHandler {
  return async (req, res, next) => {
    try {
      if (!req.user) throw new AuthenticationError();
      const userId = req.user.userId;
      const data = await runFinancialTransaction(async tx => {
        await requireCurrentAdmin(userId, { action, domainLabel: 'accounting', ipAddress: req.ip ?? null }, tx);
        return operation(req, tx, userId);
      }, options.timeoutMs ? { timeoutMs: options.timeoutMs } : {});
      res.status(options.status ?? 200).json({ success: true, data });
    } catch (error) {
      next(error instanceof z.ZodError ? new ValidationError(`Validation failed: ${error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`) : error);
    }
  };
}

export const accountingRoutes = Router();
accountingRoutes.use(requireRole(['ADMIN']));

const statuses = ['POSTED', 'OPENING_ABSORBED', 'NO_MONETARY_EFFECT', 'WAITING_FOR_OPENING', 'MISSING', 'NEEDS_REVIEW', 'RESOLVED'] as const;
accountingRoutes.get('/settings', accountingEndpoint('ACCOUNTING_SETTINGS_READ', async (_req, tx) => tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } })));
accountingRoutes.patch('/settings', accountingEndpoint('ACCOUNTING_SETTINGS_UPDATE', (req, tx) =>
  updateAccountingSettings(tx, z.object({ startDate: accountingDate.optional(), homeBranchId: accountingUuid.optional() }).strict().parse(req.body))));
// Raw changes written outside a money transaction (data migrations, repairs,
// manual SQL) are covered before anything reads or relies on completeness.
const withSweep = async <T extends object>(tx: Tx, operation: () => Promise<T>) => {
  const sweep = await sweepUncoveredChanges(tx);
  return { ...(await operation()), sweep };
};
accountingRoutes.post('/capture/sweep', accountingEndpoint('ACCOUNTING_CAPTURE_SWEEP', (_req, tx) => sweepUncoveredChanges(tx), { timeoutMs: 300_000 }));
accountingRoutes.get('/opening/preview', accountingEndpoint('ACCOUNTING_OPENING_PREVIEW', (req, tx) => {
  const { startDate } = z.object({ startDate: accountingDate.optional() }).strict().parse(req.query);
  return withSweep(tx, () => openingPreview(tx, startDate));
}, { timeoutMs: 300_000 }));
accountingRoutes.post('/opening', accountingEndpoint('ACCOUNTING_OPENING_POST', (req, tx, userId) => {
  const input = z.object({ startDate: accountingDate, hash: z.string().regex(/^[0-9a-f]{64}$/) }).strict().parse(req.body);
  return withSweep(tx, () => postOpening(tx, { ...input, userId }));
}, { status: 201, timeoutMs: 300_000 }));
accountingRoutes.post('/events/:eventId/rebuild', accountingEndpoint('ACCOUNTING_EVENT_REBUILD', (req, tx, userId) =>
  rebuildAsShown(tx, { eventId: accountingUuid.parse(req.params.eventId), userId, ...z.object({ expected: z.string().regex(/^[0-9a-f]{64}$/).optional() }).strict().parse(req.body ?? {}) })));
accountingRoutes.get('/events/:eventId/rebuild', accountingEndpoint('ACCOUNTING_EVENT_REBUILD_PREVIEW', (req, tx, userId) =>
  previewRebuild(tx, { eventId: accountingUuid.parse(req.params.eventId), userId })));
accountingRoutes.post('/events/:eventId/accept', accountingEndpoint('ACCOUNTING_EVENT_ACCEPT', (req, tx, userId) => {
  const input = z.object({ reason: optionalNote(z.string().trim().max(500)), confirmed: z.boolean().optional() }).strict().parse(req.body);
  return acceptNoLedgerEffect(tx, { eventId: accountingUuid.parse(req.params.eventId), userId, ...input });
}));
accountingRoutes.post('/catch-up', accountingEndpoint('ACCOUNTING_CATCH_UP', (_req, tx) => withSweep(tx, () => catchUp(tx)), { timeoutMs: 300_000 }));
accountingRoutes.get('/completeness', accountingEndpoint('ACCOUNTING_COMPLETENESS', (req, tx) => {
  const input = z.object({
    from: accountingDate.optional(), to: accountingDate.optional(), status: z.enum(statuses).optional(),
    page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(500).default(100),
  }).strict().parse(req.query);
  return withSweep(tx, () => completeness(tx, input));
}, { timeoutMs: 300_000 }));

// A typed note is never required: a blank one becomes the automatic sentence in the service.
const reason = optionalNote();
const monthBody = z.object({ year: z.coerce.number().int().min(2000).max(9999), month: z.coerce.number().int().min(1).max(12) });
const amountText = z.string().trim().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'Enter an exact positive amount');
accountingRoutes.get('/periods', accountingEndpoint('ACCOUNTING_PERIODS_READ', (_req, tx) => listPeriods(tx)));
accountingRoutes.post('/periods/close', accountingEndpoint('ACCOUNTING_PERIOD_CLOSE', (req, tx, userId) => {
  const input = monthBody.strict().parse(req.body);
  return withSweep(tx, () => closePeriod(tx, { ...input, userId }));
}, { timeoutMs: 300_000 }));
accountingRoutes.post('/periods/reopen', accountingEndpoint('ACCOUNTING_PERIOD_REOPEN', (req, tx, userId) =>
  reopenPeriod(tx, { ...monthBody.extend({ reason }).strict().parse(req.body), userId })));
accountingRoutes.get('/periods/:year/:month', accountingEndpoint('ACCOUNTING_PERIOD_READ', (req, tx) =>
  withSweep(tx, () => periodDetail(tx, monthBody.strict().parse(req.params))), { timeoutMs: 300_000 }));
accountingRoutes.post('/manual-journals', accountingEndpoint('ACCOUNTING_MANUAL_JOURNAL', (req, tx, userId) => createManualJournal(tx, {
  ...z.object({ requestId: accountingUuid, entryDate: accountingDate, reason, lines: z.array(z.object({
    accountId: accountingUuid, side: z.enum(['DEBIT', 'CREDIT']), branchId: accountingUuid, currency: z.enum(['USD', 'LBP']),
    nativeAmount: amountText, amountUsd: amountText.optional(), description: z.string().trim().max(500).optional(),
  }).strict()).min(2).max(100) }).strict().parse(req.body), userId }), { status: 201 }));
accountingRoutes.post('/manual-journals/:entryId/reverse', accountingEndpoint('ACCOUNTING_MANUAL_REVERSAL', (req, tx, userId) => reverseManualJournal(tx, {
  ...z.object({ entryDate: accountingDate, reason }).strict().parse(req.body), entryId: accountingUuid.parse(req.params.entryId), userId }), { status: 201 }));

const range = { from: accountingDate.optional(), to: accountingDate.optional(), branchId: accountingUuid.optional() };
const paging = { page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(500).default(50) };
accountingRoutes.get('/accounts', accountingEndpoint('ACCOUNTING_ACCOUNTS_READ', (_req, tx) => tx.ledgerAccount.findMany({
  select: { id: true, code: true, nameEn: true, nameAr: true, accountClass: true, nature: true, parentId: true, isPostable: true, isControl: true, isActive: true }, orderBy: { code: 'asc' } })));
accountingRoutes.get('/reports/journal', accountingEndpoint('ACCOUNTING_JOURNAL_REPORT', (req, tx) =>
  journalReport(tx, z.object({ ...range, ...paging, sourceType: z.string().trim().max(64).optional() }).strict().parse(req.query))));
accountingRoutes.get('/reports/ledger', accountingEndpoint('ACCOUNTING_LEDGER_REPORT', (req, tx) => ledgerReport(tx, z.object({ ...range, ...paging, accountId: accountingUuid,
  customerId: accountingUuid.optional(), supplierId: accountingUuid.optional(), cashBoxId: accountingUuid.optional(), staffUserId: accountingUuid.optional(), productId: accountingUuid.optional() }).strict().parse(req.query))));
accountingRoutes.get('/reports/trial-balance', accountingEndpoint('ACCOUNTING_TRIAL_BALANCE', (req, tx) => trialBalance(tx, z.object(range).strict().parse(req.query))));
accountingRoutes.get('/reports/profit-and-loss', accountingEndpoint('ACCOUNTING_PROFIT_AND_LOSS', (req, tx) => profitAndLoss(tx, z.object(range).strict().parse(req.query))));
accountingRoutes.get('/reports/balance-sheet', accountingEndpoint('ACCOUNTING_BALANCE_SHEET', (req, tx) =>
  balanceSheet(tx, z.object({ asOf: accountingDate.optional(), branchId: accountingUuid.optional() }).strict().parse(req.query))));
accountingRoutes.get('/reports/statements/:party/:partyId', accountingEndpoint('ACCOUNTING_STATEMENT', (req, tx) => partyStatement(tx, {
  ...z.object({ from: accountingDate.optional(), to: accountingDate.optional(), page: paging.page.optional(), pageSize: paging.pageSize.optional() }).strict().parse(req.query),
  party: z.enum(['CUSTOMER', 'SUPPLIER']).parse(String(req.params.party).toUpperCase()), partyId: accountingUuid.parse(req.params.partyId) })));
accountingRoutes.get('/reconciliation', accountingEndpoint('ACCOUNTING_RECONCILIATION', (_req, tx) => reconciliation(tx), { timeoutMs: 120_000 }));
accountingRoutes.get('/entries/:entryId', accountingEndpoint('ACCOUNTING_ENTRY_READ', (req, tx) => journalEntryDetail(tx, accountingUuid.parse(req.params.entryId))));
accountingRoutes.get('/events/:eventId', accountingEndpoint('ACCOUNTING_EVENT_READ', (req, tx) => eventDetail(tx, accountingUuid.parse(req.params.eventId))));
accountingRoutes.get('/entries/:entryId/trace', accountingEndpoint('ACCOUNTING_TRACE', (req, tx) => traceEntry(tx, accountingUuid.parse(req.params.entryId))));
