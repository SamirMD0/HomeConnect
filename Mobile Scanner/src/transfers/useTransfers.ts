import { useQuery } from '@tanstack/react-query';
import { useSession } from '../session/SessionProvider';
import { openLocalDb } from '../offline/expo-db';
import { readTransferBranches, readTransfers } from './transfer-store';

/** Transfers of the selected branch (cloud-paired phones) and the branches it can send to. */
export function useTransfers() {
  const session = useSession();
  const pairing = session.cloudPairing;
  const branchId = session.branch.selected?.id ?? '';
  const role = pairing?.role ?? 'EMPLOYEE';
  const enabled = session.mode === 'cloud' && Boolean(pairing && branchId);
  const query = useQuery({
    queryKey: ['transfers', pairing?.deviceId ?? '', pairing?.userId ?? '', branchId],
    enabled,
    queryFn: async () => {
      const db = await openLocalDb();
      return { transfers: await readTransfers(db, { branchId }), branches: await readTransferBranches(db) };
    },
    // Local SQLite only: re-read as the sync stores new records.
    refetchInterval: 3000,
  });
  return { ...query, enabled, branchId, role, isAdmin: role === 'ADMIN' };
}
