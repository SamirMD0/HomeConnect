import type { LocalDb } from '../offline/local-db';
import type { TransferBranch, TransferRecord } from './transfer-model';

/** The selected branch's transfers, both directions: each record on the phone is one branch's side. */
export async function readTransfers(db: LocalDb, input: { branchId: string }): Promise<TransferRecord[]> {
  const rows = await db.query<{ data: string }>(
    "SELECT data FROM records WHERE entity IN ('stock_transfer_out','stock_transfer_in') AND branch_id=? ORDER BY id", [input.branchId]);
  return rows.map((row) => JSON.parse(row.data) as TransferRecord);
}
/** Every active branch of the shop, as the PC offers them as destinations. */
export async function readTransferBranches(db: LocalDb): Promise<TransferBranch[]> {
  const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='transfer_branch' ORDER BY id");
  return rows.map((row) => JSON.parse(row.data) as TransferBranch).filter((branch) => branch.isActive)
    .sort((a, b) => a.name.localeCompare(b.name));
}
