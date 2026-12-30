import { useQuery } from '@tanstack/react-query';
import { useSession } from '../session/SessionProvider';
import { openLocalDb } from '../offline/expo-db';
import { readJobSuppliers, readRepairers } from './repair-store';

/** The names a repair page offers, from the phone's own copy, so they work offline. */
export function useRepairers(enabled: boolean) {
  const pairing = useSession().cloudPairing;
  return useQuery({
    queryKey: ['repairers', pairing?.deviceId ?? '', pairing?.userId ?? ''], enabled,
    queryFn: async () => readRepairers(await openLocalDb()), refetchInterval: 5000,
  });
}
export function useJobSuppliers(branchId: string, search: string, enabled: boolean) {
  const pairing = useSession().cloudPairing;
  return useQuery({
    queryKey: ['repair-suppliers', pairing?.deviceId ?? '', pairing?.userId ?? '', branchId, search], enabled,
    queryFn: async () => readJobSuppliers(await openLocalDb(), { branchId, search }),
    placeholderData: (previous) => previous,
  });
}
