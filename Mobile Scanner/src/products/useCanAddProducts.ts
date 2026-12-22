import { useQuery } from '@tanstack/react-query';
import { useSession } from '../session/SessionProvider';
import { accountRole } from '../permissions/account-role';
import { openLocalDb } from '../offline/expo-db';
import { mayAddProducts, readPcRole } from './product-access';

/** Cloud-paired phones only. `loading` until the phone knows an employee-paired user's PC role. */
export function useCanAddProducts() {
  const session = useSession();
  const pairing = session.cloudPairing;
  const query = useQuery({
    queryKey: ['pc-role', pairing?.deviceId ?? '', pairing?.userId ?? ''],
    enabled: session.mode === 'cloud' && Boolean(pairing),
    queryFn: async () => readPcRole(await openLocalDb()),
    // Local SQLite only: re-read as the sync stores new records.
    refetchInterval: 3000,
  });
  const canAdd = session.mode === 'cloud' && mayAddProducts(accountRole(pairing), query.data);
  return { canAdd, loading: query.isLoading && !canAdd };
}
