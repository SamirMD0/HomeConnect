import type { LocalDb } from '../offline/local-db';
import type { CardProduct, PrintJobRecord } from './card-model';

/** My print requests of the selected branch, from the records the sync stored (the relay sends a user only their own). */
export async function readPrintJobs(db: LocalDb, input: { branchId: string }): Promise<PrintJobRecord[]> {
  const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='print_job' AND branch_id=? ORDER BY id", [input.branchId]);
  return rows.map((row) => JSON.parse(row.data) as PrintJobRecord);
}
/** Products the PC marked "price changed since the last card". The text filter only narrows what is parsed. */
export async function readNeedsCard(db: LocalDb): Promise<CardProduct[]> {
  const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='product' AND data LIKE '%\"PRICE_CHANGED\"%' ORDER BY id");
  return rows.map((row) => JSON.parse(row.data) as CardProduct).filter((product) => product.cardStatus?.status === 'PRICE_CHANGED');
}
/** One product as this phone holds it (for a code that was scanned). */
export async function readProductByCode(db: LocalDb, code: string): Promise<CardProduct | null> {
  const wanted = code.trim().toLowerCase();
  if (!wanted) return null;
  const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='product' AND (lower(data) LIKE ?) ORDER BY id", [`%${wanted.replace(/[%_]/g, '')}%`]);
  for (const row of rows) {
    const product = JSON.parse(row.data) as CardProduct;
    if ([product.barcode, product.sku].some((value) => value && value.toLowerCase() === wanted)) return product;
  }
  return null;
}
/** Products by id, in the order asked (a request started from a list or a product screen). */
export async function readProductsByIds(db: LocalDb, ids: string[]): Promise<CardProduct[]> {
  const found: CardProduct[] = [];
  for (const id of ids) {
    const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='product' AND id=?", [id]);
    if (rows[0]) found.push(JSON.parse(rows[0].data) as CardProduct);
  }
  return found;
}
