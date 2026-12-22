import type { OutboxRow } from './outbox';

/** Work still only on this phone: not yet at the server, or missing its photo. */
export const unsentCount = (rows: Pick<OutboxRow, 'local_status' | 'archived'>[]) =>
  rows.filter((row) => !row.archived && (row.local_status === 'queued' || row.local_status === 'awaiting_photo')).length;
/** `null`: the saved work could not be read, so nobody knows whether any is waiting. */
export const unsentWarning = (count: number | null) => count === null
  ? 'Could not check for work that has not been sent yet. Signing out deletes any that is left on this phone.' :
  `${count} ${count === 1 ? 'item has' : 'items have'} not been sent yet. Signing out deletes ${count === 1 ? 'it' : 'them'} from this phone.`;
