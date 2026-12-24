import { useQuery } from '@tanstack/react-query';
import { lookupGet } from '../api/lookup-http';
import type { TreasuryBox } from '../funds/funds-model';
import { useLookup } from '../lookup/useLookup';
import { openLocalDb } from '../offline/expo-db';

/** One branch's money boxes: the saved copy away from the shop, the PC's own on the shop Wi-Fi. */
export function useBranchBoxes(branchId: string, enabled: boolean) {
  const { client, key, session } = useLookup(), cloud = session.mode === 'cloud';
  return useQuery({
    queryKey: key('deposit-boxes', { cloud, branchId }), enabled: enabled && Boolean(branchId),
    queryFn: async () => {
      if (!cloud) return lookupGet<TreasuryBox[]>(client, '/treasury/boxes');
      const rows = await (await openLocalDb()).query<{ data: string }>("SELECT data FROM records WHERE entity='treasury_box' AND branch_id=?", [branchId]);
      return rows.map((row) => JSON.parse(row.data) as TreasuryBox);
    },
  });
}
