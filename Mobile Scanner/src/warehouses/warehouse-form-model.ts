import type { WarehousePayload } from '../stock/warehouse-api';

export interface WarehouseDraft { name: string; contact: string; phone: string; capacity: string; isActive: boolean }

/** The PC's rules: a name is required; capacity is a whole number above zero or nothing. */
export function warehousePayload(draft: WarehouseDraft): WarehousePayload {
  const name = draft.name.trim();
  if (!name) throw new Error('A warehouse needs a name.');
  const typed = draft.capacity.trim();
  if (typed && (!/^\d+$/.test(typed) || Number(typed) < 1 || Number(typed) > 2_147_483_647))
    throw new Error('Capacity is a whole number of pieces above zero, or empty.');
  return { name, contact: draft.contact.trim() || null, phone: draft.phone.trim() || null, capacity: typed ? Number(typed) : null, isActive: draft.isActive };
}
