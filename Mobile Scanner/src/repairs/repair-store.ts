import type { LocalDb } from '../offline/local-db';
import type { ServiceJobRecord } from './repair-model';

/** The selected branch's service jobs on this phone (open, and closed in the last 90 days). */
export async function readRepairs(db: LocalDb, input: { branchId: string }): Promise<ServiceJobRecord[]> {
  const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='service_job' AND branch_id=? ORDER BY id", [input.branchId]);
  return rows.map((row) => JSON.parse(row.data) as ServiceJobRecord);
}
