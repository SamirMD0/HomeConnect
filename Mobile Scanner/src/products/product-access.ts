/** Who the phone offers "Add product" to. The shop PC checks again when the action arrives. */
import { canCreateProducts } from '../../../shared/product-permissions';
import type { LocalDb } from '../offline/local-db';

/**
 * Pairing knows only ADMIN and EMPLOYEE, so an accountant's real role comes from
 * the figure the PC sends to that user alone (their funds box, `my_cash`).
 */
export async function readPcRole(db: LocalDb): Promise<string | null> {
  const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='my_cash' ORDER BY id");
  const latest = rows.map((row) => JSON.parse(row.data) as { updatedAt?: string; userRole?: string })
    .filter((row) => row.userRole).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
  return latest?.userRole ?? null;
}
export const mayAddProducts = (pairingRole: string | undefined, pcRole: string | null | undefined) =>
  canCreateProducts(pairingRole) || canCreateProducts(pcRole);

export const ASK_ADMIN = 'Not in the system. Ask an admin to add it.';
