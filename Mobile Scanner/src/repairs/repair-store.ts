import type { LocalDb } from '../offline/local-db';
import type { ServiceJobRecord } from './repair-model';
import type { JobSupplier, Repairer } from './repair-answers';

/** The selected branch's service jobs on this phone (open, and closed in the last 90 days). */
export async function readRepairs(db: LocalDb, input: { branchId: string }): Promise<ServiceJobRecord[]> {
  const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='service_job' AND branch_id=? ORDER BY id", [input.branchId]);
  return rows.map((row) => JSON.parse(row.data) as ServiceJobRecord);
}

/** The admins who may take a workshop repair, by name. Empty until an updated PC has sent them. */
export async function readRepairers(db: LocalDb): Promise<Repairer[]> {
  const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='repairer'");
  return rows.map((row) => JSON.parse(row.data) as Repairer).sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/** How many suppliers the picker lists at once, like the PC's. */
export const SUPPLIER_LIMIT = 20;
/** Active suppliers of the job's own branch whose name, company or phone holds what was typed. */
export async function readJobSuppliers(db: LocalDb, input: { branchId: string; search: string }): Promise<JobSupplier[]> {
  const like = `%${input.search.trim().replace(/[\\%_]/g, (sign) => `\\${sign}`)}%`;
  return db.query<JobSupplier & object>(
    `SELECT id, json_extract(data,'$.name') AS name, json_extract(data,'$.companyName') AS companyName, json_extract(data,'$.phone') AS phone
     FROM records WHERE entity='supplier' AND branch_id=? AND json_extract(data,'$.isActive')=1
       AND (json_extract(data,'$.name') LIKE ? ESCAPE '\\' OR json_extract(data,'$.companyName') LIKE ? ESCAPE '\\' OR json_extract(data,'$.phone') LIKE ? ESCAPE '\\')
     ORDER BY json_extract(data,'$.name') COLLATE NOCASE, id LIMIT ${SUPPLIER_LIMIT}`,
    [input.branchId, like, like, like]);
}
