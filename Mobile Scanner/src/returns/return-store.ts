import type { LocalDb, SqlValue } from '../offline/local-db';
import type { Figure } from '../funds/funds-model';
import type { ApprovalsFigure, ReturnRecord, ReturnRequestRecord, ReturnableOrder } from './return-model';

/**
 * Returns on this phone, read from the PC records the sync stored. A user's own
 * requests are user-scoped (the relay only ever sends this phone's user's);
 * every request and the approvals figure are admin-only and never read for staff.
 */
export interface ReturnsData {
  returns: ReturnRecord[];
  requests: ReturnRequestRecord[];
  approvals: Figure<ApprovalsFigure> | null;
}
export async function readReturns(db: LocalDb, input: { branchId: string; role: string }): Promise<ReturnsData> {
  const admin = input.role === 'ADMIN';
  const rows = async <T>(entity: string) =>
    (await db.query<{ data: string }>('SELECT data FROM records WHERE entity=? AND branch_id=? ORDER BY id', [entity, input.branchId] as SqlValue[]))
      .map((row) => JSON.parse(row.data) as T);
  const [returns, mine, all, figures] = await Promise.all([
    rows<ReturnRecord>('sales_return'), rows<ReturnRequestRecord>('sales_return_request'),
    admin ? rows<ReturnRequestRecord>('sales_return_request_all') : Promise.resolve([] as ReturnRequestRecord[]),
    admin ? rows<Figure<ApprovalsFigure>>('approvals') : Promise.resolve([] as Figure<ApprovalsFigure>[]),
  ]);
  const latest = figures.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  return { returns, requests: [...all, ...mine], approvals: latest ? { response: latest.response, updatedAt: latest.updatedAt, businessDate: latest.businessDate } : null };
}

/** The sale a return starts from: the copy of the PC's order this phone already holds. */
export async function readOrderForReturn(db: LocalDb, id: string): Promise<ReturnableOrder | null> {
  const found = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='sales_order' AND id=?", [id]);
  return found[0] ? (JSON.parse(found[0].data) as ReturnableOrder) : null;
}
