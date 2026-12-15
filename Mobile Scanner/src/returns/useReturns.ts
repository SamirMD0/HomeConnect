import { useQuery } from '@tanstack/react-query';
import { useSession } from '../session/SessionProvider';
import { openLocalDb } from '../offline/expo-db';
import { readPcRole } from '../products/product-access';
import { readFunds } from '../funds/funds-store';
import { handoversToDecide } from '../funds/funds-model';
import { approvalsInbox, mayApprove } from './return-model';
import { readReturns } from './return-store';

/** Returns and approvals of the selected branch (cloud-paired phones), read from this phone's copy. */
export function useReturns() {
  const session = useSession();
  const pairing = session.cloudPairing;
  const branchId = session.branch.selected?.id ?? '';
  const role = pairing?.role ?? 'EMPLOYEE';
  const enabled = session.mode === 'cloud' && Boolean(pairing && branchId);
  const query = useQuery({
    queryKey: ['returns', pairing?.deviceId ?? '', pairing?.userId ?? '', branchId, role],
    enabled,
    queryFn: async () => {
      const db = await openLocalDb();
      const data = await readReturns(db, { branchId, role });
      const pcRole = await readPcRole(db);
      const approver = mayApprove(role, pcRole);
      const funds = approver ? await readFunds(db, { branchId, role: 'ADMIN' }) : null;
      const handovers = funds ? handoversToDecide(funds.myCash, funds.summary) : { list: [], updatedAt: undefined, known: false };
      return { ...data, pcRole, approver, handovers, inbox: approvalsInbox(data.requests, data.returns) };
    },
    // Local SQLite only: re-read as the sync stores new records.
    refetchInterval: 3000,
  });
  return { ...query, enabled, branchId, userId: pairing?.userId ?? '', role, isAdmin: role === 'ADMIN' };
}
