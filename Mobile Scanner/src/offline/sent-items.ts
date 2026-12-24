import type { OutboxRow } from './outbox';

/**
 * Payments this phone sent that the PC's own figures may not show yet. They
 * appear at once on the customer or supplier page, marked "Sent", then
 * "Received on PC" for a short while (until the PC's records arrive), or
 * "Failed – tap to see why". Display only: nothing here can send again.
 */
export type SentState = 'sent' | 'received' | 'failed';
export interface SentItem {
  id: string;
  summary: string;
  amount: string | null;
  currency: string | null;
  state: SentState;
  label: string;
  at: string;
}

/** How long a received payment stays on the page while the PC's records arrive. */
export const RECEIVED_SHOWN_MS = 2 * 60_000;

const LABELS: Record<SentState, string> = { sent: 'Sent', received: 'Received on PC', failed: 'Failed – tap to see why' };

export function sentItems(
  rows: OutboxRow[],
  type: OutboxRow['type'] | OutboxRow['type'][],
  match: (payload: Record<string, unknown>) => boolean,
  now = Date.now()
): SentItem[] {
  const items: SentItem[] = [], types = Array.isArray(type) ? type : [type];
  for (const row of rows) {
    if (!types.includes(row.type) || row.archived) continue;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(row.payload);
    } catch {
      continue;
    }
    if (!match(payload)) continue;
    const state: SentState =
      row.local_status === 'applied' ? 'received' : row.local_status === 'refused' || row.local_status === 'failed' ? 'failed' : 'sent';
    if (state === 'received' && now - (Date.parse(row.updated_at) || 0) > RECEIVED_SHOWN_MS) continue;
    items.push({
      id: row.id,
      summary: row.summary,
      amount: typeof payload.amount === 'string' ? payload.amount : typeof payload.amount === 'number' ? String(payload.amount) : null,
      currency: typeof payload.currency === 'string' ? payload.currency : null,
      state,
      label: LABELS[state],
      at: row.created_at,
    });
  }
  return items.sort((a, b) => b.at.localeCompare(a.at));
}
