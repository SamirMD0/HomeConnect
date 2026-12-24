import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import { AuthenticationError, ValidationError } from '../../lib/errors';
import type { BranchScope } from '../branches/branch-scope';
import { todayInBusinessTimezone } from '../financial/domain/business-date';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { treasuryWriteBranch, type TreasuryTx } from './treasury-policy';

export type TreasuryContext = { userId: string; scope: BranchScope; branchId: string };
/** One money request: branch, transaction, then the usual answer. A write needs one branch. */
export function endpoint(operation: (req: Request, tx: TreasuryTx, context: TreasuryContext) => Promise<unknown>, write = false, status = 200, afterCommit?: (scope: BranchScope) => Promise<unknown>): RequestHandler {
  return async (req, res, next) => {
    try {
      if (!req.user || !req.branchScope) throw new AuthenticationError();
      const scope = req.branchScope;
      const branchId = write ? treasuryWriteBranch(scope) : '';
      const data = await runFinancialTransaction(tx => operation(req, tx, { userId: req.user!.userId, scope, branchId }));
      if (afterCommit) await afterCommit(scope);
      res.status(status).json({ success: true, data, meta: { canWrite: scope.mode === 'single' && scope.branchIds.length === 1, businessDate: todayInBusinessTimezone() } });
    } catch (error) {
      next(error instanceof z.ZodError ? new ValidationError(`Validation failed: ${error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`) : error);
    }
  };
}
