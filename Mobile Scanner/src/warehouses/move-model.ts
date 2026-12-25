/** Moving stock between a branch's places, and the moves this phone has not finished, as plain data. */
import { actionMessage, type OutboxRow } from '../offline/outbox';
import { englishMessage } from '../stock/stock-logic';
import { PLACE_GONE, placeGone, placeHeld, placeName, type Places } from '../stock/places-model';
import type { MoveStockPayload } from '../stock/warehouse-api';

export interface MoveForm {
  product: { id: string; name: string } | null;
  /** '' is the shop floor. */
  from: string;
  /** Null until the person chooses: a destination is never assumed. */
  to: string | null;
  quantity: number;
}

/** What stops the move, or '' when it may be sent. The PC decides again when it arrives. */
export function moveProblem(form: MoveForm, places: Places): string {
  if (!form.product) return 'Choose a product';
  if (places.status === 'loading') return 'Reading the places…';
  if (places.status === 'error') return 'The places could not be read';
  if (places.status === 'none') return 'This branch has no warehouse';
  if (form.to === null) return 'Choose a place to move to';
  if (placeGone(places, form.from) || placeGone(places, form.to)) return PLACE_GONE;
  if (form.from === form.to) return 'Choose two different places';
  if (!Number.isInteger(form.quantity) || form.quantity < 1) return 'Enter a whole quantity above zero';
  const held = placeHeld(places.data, form.from) ?? 0;
  return form.quantity > held ? `Only ${held} there` : '';
}

export const movePayload = (form: MoveForm): MoveStockPayload => ({
  productId: form.product!.id,
  quantity: form.quantity,
  fromWarehouseId: form.from || null,
  toWarehouseId: form.to || null,
});

export const moveSummary = (form: MoveForm, places: Places) =>
  `Move ${form.quantity} × ${form.product!.name}: ${placeName(places.data, form.from)} → ${placeName(places.data, form.to)}`;

export interface PendingMove { id: string; summary: string; refused: boolean; message: string; productId: string }

export const MOVE_REFUSED_HELP = 'Nothing was moved. Check what each place holds, then move again.';

/** This branch's moves the PC has not applied, newest first; only the latest few refusals are kept on screen. */
export function pendingMoves(rows: OutboxRow[], branchId: string, productId?: string): PendingMove[] {
  let refusals = 0;
  return [...rows]
    .filter((row) => row.type === 'warehouse.move' && row.branch_id === branchId && row.local_status !== 'applied')
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .flatMap((row) => {
      let id = '';
      try {
        id = String(JSON.parse(row.payload).productId ?? '');
      } catch {}
      if (productId && id !== productId) return [];
      const refused = row.local_status === 'refused' || row.local_status === 'failed';
      if (refused && ++refusals > 3) return [];
      return [{ id: row.id, summary: row.summary, refused, message: englishMessage(actionMessage(row)), productId: id }];
    });
}

/** Creating and editing go straight to the PC (there is no queued action), and only for an admin. */
export const canManageWarehouses = (mode: string, role: string | null | undefined) => mode !== 'cloud' && role === 'ADMIN';
