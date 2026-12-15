import { useQuery } from '@tanstack/react-query';
import { useSession } from '../session/SessionProvider';
import { openLocalDb } from '../offline/expo-db';
import { needsCardList } from './card-model';
import { readNeedsCard, readPrintJobs } from './card-store';

/** My print requests and the products that need a new card, read from this phone's copy (cloud-paired phones). */
export function useCards() {
  const session = useSession();
  const pairing = session.cloudPairing;
  const branchId = session.branch.selected?.id ?? '';
  const enabled = session.mode === 'cloud' && Boolean(pairing && branchId);
  const query = useQuery({
    queryKey: ['cards', pairing?.deviceId ?? '', pairing?.userId ?? '', branchId],
    enabled,
    queryFn: async () => {
      const db = await openLocalDb();
      const [jobs, needs] = await Promise.all([readPrintJobs(db, { branchId }), readNeedsCard(db)]);
      return { jobs, needs: needsCardList(needs) };
    },
    // Local SQLite only: re-read as the sync stores new records.
    refetchInterval: 3000,
  });
  return { ...query, enabled, branchId, role: pairing?.role ?? 'EMPLOYEE' };
}
