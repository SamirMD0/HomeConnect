import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { AuthenticationError, ValidationError } from '../../lib/errors';
import { requireCurrentAdmin } from '../../lib/admin-verification';
import { requireRole } from '../../middleware/role.middleware';
import { databaseUuidSchema } from '../../validators/database-uuid';
import { parseBusinessDate } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { catchUp, completeness, openingPreview, postOpening, updateAccountingSettings } from './opening.service';
import { closePeriod, listPeriods, reopenPeriod } from './period-close.service';
import { createManualJournal, reverseManualJournal } from './manual-journals';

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

const statuses = ['POSTED', 'OPENING_ABSORBED', 'NO_MONETARY_EFFECT', 'WAITING_FOR_OPENING', 'MISSING', 'NEEDS_REVIEW'] as const;
accountingRoutes.get('/settings', accountingEndpoint('ACCOUNTING_SETTINGS_READ', async (_req, tx) => tx.accountingSettings.findUniqueOrThrow({ where: { id: 1 } })));
accountingRoutes.patch('/settings', accountingEndpoint('ACCOUNTING_SETTINGS_UPDATE', (req, tx) =>
  updateAccountingSettings(tx, z.object({ startDate: accountingDate.optional(), homeBranchId: accountingUuid.optional() }).strict().parse(req.body))));
accountingRoutes.get('/opening/preview', accountingEndpoint('ACCOUNTING_OPENING_PREVIEW', (req, tx) =>
  openingPreview(tx, z.object({ startDate: accountingDate.optional() }).strict().parse(req.query).startDate), { timeoutMs: 120_000 }));
accountingRoutes.post('/opening', accountingEndpoint('ACCOUNTING_OPENING_POST', (req, tx, userId) =>
  postOpening(tx, { ...z.object({ startDate: accountingDate, hash: z.string().regex(/^[0-9a-f]{64}$/) }).strict().parse(req.body), userId }), { status: 201, timeoutMs: 300_000 }));
accountingRoutes.post('/catch-up', accountingEndpoint('ACCOUNTING_CATCH_UP', (_req, tx) => catchUp(tx), { timeoutMs: 300_000 }));
accountingRoutes.get('/completeness', accountingEndpoint('ACCOUNTING_COMPLETENESS', (req, tx) => completeness(tx, z.object({
  from: accountingDate.optional(), to: accountingDate.optional(), status: z.enum(statuses).optional(),
  page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(500).default(100),
}).strict().parse(req.query)), { timeoutMs: 120_000 }));

const reasonText = z.string().trim().min(1, 'Give a reason').max(1000);
const monthBody = z.object({ year: z.coerce.number().int().min(2000).max(9999), month: z.coerce.number().int().min(1).max(12) });
const amountText = z.string().trim().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'Enter an exact positive amount');
accountingRoutes.get('/periods', accountingEndpoint('ACCOUNTING_PERIODS_READ', (_req, tx) => listPeriods(tx)));
accountingRoutes.post('/periods/close', accountingEndpoint('ACCOUNTING_PERIOD_CLOSE', (req, tx, userId) =>
  closePeriod(tx, { ...monthBody.strict().parse(req.body), userId }), { timeoutMs: 120_000 }));
accountingRoutes.post('/periods/reopen', accountingEndpoint('ACCOUNTING_PERIOD_REOPEN', (req, tx, userId) =>
  reopenPeriod(tx, { ...monthBody.extend({ reason: reasonText }).strict().parse(req.body), userId })));
accountingRoutes.post('/manual-journals', accountingEndpoint('ACCOUNTING_MANUAL_JOURNAL', (req, tx, userId) => createManualJournal(tx, {
  ...z.object({ requestId: accountingUuid, entryDate: accountingDate, reason: reasonText, lines: z.array(z.object({
    accountId: accountingUuid, side: z.enum(['DEBIT', 'CREDIT']), branchId: accountingUuid, currency: z.enum(['USD', 'LBP']),
    nativeAmount: amountText, amountUsd: amountText.optional(), description: z.string().trim().max(500).optional(),
  }).strict()).min(2).max(100) }).strict().parse(req.body), userId }), { status: 201 }));
accountingRoutes.post('/manual-journals/:entryId/reverse', accountingEndpoint('ACCOUNTING_MANUAL_REVERSAL', (req, tx, userId) => reverseManualJournal(tx, {
  ...z.object({ entryDate: accountingDate, reason: reasonText }).strict().parse(req.body), entryId: accountingUuid.parse(req.params.entryId), userId }), { status: 201 }));
