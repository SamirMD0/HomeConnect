import { useQuery } from '@tanstack/react-query';
import { useSession } from '../session/SessionProvider';
import { openLocalDb } from '../offline/expo-db';
import { readRepairs } from './repair-store';

/** Service jobs of the selected branch (cloud-paired phones). The role decides which moves are offered. */
export function useRepairs() {
  const session = useSession();
  const pairing = session.cloudPairing;
  const branchId = session.branch.selected?.id ?? '';
  const role = pairing?.role ?? 'EMPLOYEE';
  const enabled = session.mode === 'cloud' && Boolean(pairing && branchId);
  const query = useQuery({
    queryKey: ['repairs', pairing?.deviceId ?? '', pairing?.userId ?? '', branchId],
    enabled,
    queryFn: async () => readRepairs(await openLocalDb(), { branchId }),
    // Local SQLite only: re-read as the sync stores new records.
    refetchInterval: 3000,
  });
  return { ...query, enabled, branchId, role, isAdmin: role === 'ADMIN' };
}
