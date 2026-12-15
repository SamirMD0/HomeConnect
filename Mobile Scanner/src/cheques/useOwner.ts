import { useQuery } from '@tanstack/react-query';
import { useSession } from '../session/SessionProvider';
import { openLocalDb } from '../offline/expo-db';
import { readOwner } from './cheque-store';

/** Cheques and owner figures for the selected branch (cloud-paired admin phones only). */
export function useOwner() {
  const session = useSession();
  const pairing = session.cloudPairing;
  const branchId = session.branch.selected?.id ?? '';
  const role = pairing?.role ?? 'EMPLOYEE';
  const enabled = session.mode === 'cloud' && Boolean(pairing && branchId) && role === 'ADMIN';
  const query = useQuery({
    queryKey: ['owner', pairing?.deviceId ?? '', pairing?.userId ?? '', branchId, role],
    enabled,
    queryFn: async () => readOwner(await openLocalDb(), { branchId, role }),
    refetchInterval: 3000,
  });
  return { ...query, enabled, branchId, isAdmin: role === 'ADMIN' };
}
