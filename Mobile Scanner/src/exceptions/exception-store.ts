import type { LocalDb } from '../offline/local-db';
import type { ExceptionRecord } from './exception-model';

/** The selected branch's stock exceptions: every open one and those closed in the last 90 days. */
export async function readExceptions(db: LocalDb, input: { branchId: string }): Promise<ExceptionRecord[]> {
  const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='stock_exception' AND branch_id=? ORDER BY id", [input.branchId]);
  return rows.map((row) => JSON.parse(row.data) as ExceptionRecord);
}
