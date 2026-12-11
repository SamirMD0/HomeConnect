import { logger } from '../../lib/logger';
import { runFinancialTransaction } from '../financial/infrastructure/transaction';
import { sweepUncoveredChanges } from './capture-transaction';

/**
 * Best-effort coverage of raw changes written outside a money transaction
 * (bundled data migrations at update time, maintenance repairs). It never
 * blocks startup or the repair: anything left is swept again by the admin's
 * accounting screens, and the opening and month close refuse to run over it.
 */
export async function sweepAccountingInBackground(reason: string): Promise<void> {
  try {
    const result = await runFinancialTransaction(tx => sweepUncoveredChanges(tx, { maxTransactions: 500 }), { timeoutMs: 300_000 });
    if (result.transactions || result.failures.length) logger.info(`Accounting capture sweep (${reason}): ${result.changes} change(s) in ${result.transactions} transaction(s) covered, ${result.failures.length} failed, ${result.remaining} left`);
  } catch (error) {
    logger.warn(`Accounting capture sweep (${reason}) did not finish: ${error instanceof Error ? error.message : String(error)}`);
  }
}
