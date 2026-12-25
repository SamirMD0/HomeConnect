import { useSyncStatus } from '../offline/sync-status';
import { useOutbox } from '../offline/useOutbox';
import { useSession } from '../session/SessionProvider';
import { busyDeposits } from './deposit-model';

/** Deposits to leave alone for now. On the shop Wi-Fi every action is saved at once, so none are. */
export function useBusyDeposits(): Set<string> {
  const outbox = useOutbox(false, useSession().mode === 'cloud');
  return busyDeposits(outbox.data ?? [], useSyncStatus().lastSyncAt);
}
