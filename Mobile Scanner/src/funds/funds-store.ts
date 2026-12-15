import type { LocalDb, SqlValue } from '../offline/local-db';
import type { ExpenseCategory, Figure, MyCash, TreasuryBox, TreasurySummary, Voucher } from './funds-model';
import { recentVouchers } from './funds-model';

/**
 * Funds box data on this phone, read from the PC records the sync stored.
 * Vouchers and my_cash are user-scoped: the relay only ever sends this
 * phone's own user's. Admin-only records are never read for staff.
 */
export interface FundsData {
  myCash: Figure<MyCash> | null;
  summary: Figure<TreasurySummary> | null;
  boxes: TreasuryBox[];
  categories: ExpenseCategory[];
  vouchers: Voucher[];
}
export async function readFunds(db: LocalDb, input: { branchId: string; role: string }, now = new Date()): Promise<FundsData> {
  const visible = input.role === 'ADMIN' ? '' : " AND (min_role IS NULL OR min_role<>'ADMIN')";
  const rows = async <T>(entity: string, branch: boolean) => {
    const values: SqlValue[] = branch ? [entity, input.branchId] : [entity];
    const found = await db.query<{ data: string }>(
      `SELECT data FROM records WHERE entity=?${branch ? ' AND branch_id=?' : ''}${visible} ORDER BY id`, values);
    return found.map((row) => JSON.parse(row.data) as T);
  };
  const figure = async <T>(entity: string) => {
    const latest = (await rows<Figure<T>>(entity, true)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    return latest ? { response: latest.response, updatedAt: latest.updatedAt, businessDate: latest.businessDate } : null;
  };
  const [myCash, summary, boxes, categories, vouchers] = await Promise.all([
    figure<MyCash>('my_cash'),
    input.role === 'ADMIN' ? figure<TreasurySummary>('treasury_summary') : Promise.resolve(null),
    rows<TreasuryBox>('treasury_box', true),
    rows<ExpenseCategory>('expense_category', false),
    rows<Voucher>('treasury_voucher', true),
  ]);
  return { myCash, summary, boxes, categories, vouchers: recentVouchers(vouchers, now) };
}
