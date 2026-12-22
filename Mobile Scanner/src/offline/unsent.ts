import type { OutboxRow } from './outbox';

/** Work still only on this phone: not yet at the server, or missing its photo. */
export const unsentCount = (rows: Pick<OutboxRow, 'local_status' | 'archived'>[]) =>
  rows.filter((row) => !row.archived && (row.local_status === 'queued' || row.local_status === 'awaiting_photo')).length;
export const unsentWarning = (count: number) =>
  `${count} ${count === 1 ? 'item has' : 'items have'} not been sent yet. Signing out deletes ${count === 1 ? 'it' : 'them'} from this phone.`;
