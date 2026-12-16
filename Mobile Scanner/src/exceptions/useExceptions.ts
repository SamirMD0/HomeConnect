import { useQuery } from '@tanstack/react-query';
import { useSession } from '../session/SessionProvider';
import { openLocalDb } from '../offline/expo-db';
import { readExceptions } from './exception-store';

/** Stock exceptions of the selected branch (cloud-paired phones), from the phone's copy. */
export function useExceptions() {
  const session = useSession();
  const pairing = session.cloudPairing;
  const branchId = session.branch.selected?.id ?? '';
  const role = pairing?.role ?? 'EMPLOYEE';
  const enabled = session.mode === 'cloud' && Boolean(pairing && branchId);
  const query = useQuery({
    queryKey: ['stock-exceptions', pairing?.deviceId ?? '', pairing?.userId ?? '', branchId],
    enabled,
    queryFn: async () => readExceptions(await openLocalDb(), { branchId }),
    // Local SQLite only: re-read as the sync stores new records.
    refetchInterval: 3000,
  });
  return { ...query, enabled, branchId, role, isAdmin: role === 'ADMIN' };
}
