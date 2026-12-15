import { useQuery } from '@tanstack/react-query';
import { useSession } from '../session/SessionProvider';
import { openLocalDb } from '../offline/expo-db';
import { readFunds } from './funds-store';

/** This phone's funds box data for the selected branch (cloud pairing only). */
export function useFunds() {
  const session = useSession();
  const pairing = session.cloudPairing;
  const branchId = session.branch.selected?.id ?? '';
  const role = pairing?.role ?? 'EMPLOYEE';
  const enabled = session.mode === 'cloud' && Boolean(pairing && branchId);
  const query = useQuery({
    queryKey: ['funds', pairing?.deviceId ?? '', pairing?.userId ?? '', branchId, role],
    enabled,
    queryFn: async () => readFunds(await openLocalDb(), { branchId, role }),
    // Local SQLite only: re-read as the sync stores new records.
    refetchInterval: 3000,
  });
  return { ...query, enabled, branchId, userId: pairing?.userId ?? '', isAdmin: role === 'ADMIN' };
}
