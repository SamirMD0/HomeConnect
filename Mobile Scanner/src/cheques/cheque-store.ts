import type { LocalDb } from '../offline/local-db';
import type { Figure } from '../funds/funds-model';
import type { ChequeRecord, OwnerSummary, OwnerToday } from './cheque-model';

/**
 * Cheques and the owner figures on this phone. All of them are admin-only
 * records: the relay never sends them to staff, and this read never looks
 * for them on a staff phone either.
 */
export interface OwnerStore {
  cheques: ChequeRecord[]; summary: Figure<OwnerSummary> | null; today: Figure<OwnerToday> | null;
  /** The latest treasury_summary of every branch this phone holds, for box balances per branch. */
  branches: { branchId: string; summary: Figure<OwnerSummary> }[];
}
export async function readOwner(db: LocalDb, input: { branchId: string; role: string }): Promise<OwnerStore> {
  if (input.role !== 'ADMIN') return { cheques: [], summary: null, today: null, branches: [] };
  const rows = async <T>(entity: string) =>
    (await db.query<{ data: string }>('SELECT data FROM records WHERE entity=? AND branch_id=? ORDER BY id', [entity, input.branchId]))
      .map((row) => JSON.parse(row.data) as T);
  const figure = async <T>(entity: string) => {
    const latest = (await rows<Figure<T>>(entity)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    return latest ? { response: latest.response, updatedAt: latest.updatedAt, businessDate: latest.businessDate } : null;
  };
  const allSummaries = async () => {
    const latest = new Map<string, Figure<OwnerSummary>>();
    const found = await db.query<{ branch_id: string; data: string }>("SELECT branch_id, data FROM records WHERE entity='treasury_summary' ORDER BY id");
    for (const row of found) {
      const figure = JSON.parse(row.data) as Figure<OwnerSummary>;
      const held = latest.get(row.branch_id);
      if (!held || figure.updatedAt > held.updatedAt) latest.set(row.branch_id, { response: figure.response, updatedAt: figure.updatedAt, businessDate: figure.businessDate });
    }
    return [...latest].map(([branchId, summary]) => ({ branchId, summary }));
  };
  const [cheques, summary, today, branches] = await Promise.all([
    rows<ChequeRecord>('cheque'), figure<OwnerSummary>('treasury_summary'), figure<OwnerToday>('owner_today'), allSummaries(),
  ]);
  return { cheques, summary, today, branches };
}
