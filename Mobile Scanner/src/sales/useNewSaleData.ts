import { useQuery } from '@tanstack/react-query';
import { todaysRate, type PaymentMethod, type SaleCurrency } from '@shared/new-sale-model';
import { lookupGet } from '../api/lookup-http';
import { openLocalDb } from '../offline/expo-db';
import { accountRole, mayInvoice } from '../permissions/account-role';
import { useLookup } from '../lookup/useLookup';
import type { TreasuryBox } from '../funds/funds-model';
import { saleBoxChoices, type BoxChoice } from './new-sale-phone';

/**
 * What the New sale screen reads besides the draft: today's rate and the
 * boxes a payment may go into. Away from the shop (cloud) both come from the
 * records the PC synced; on the shop Wi-Fi the PC answers directly.
 */
export function useNewSaleData() {
  const lookup = useLookup();
  const { session, client, scope } = lookup;
  const cloud = session.mode === 'cloud';
  const pairing = session.cloudPairing;
  const role = (cloud ? pairing?.role : session.user?.role) ?? 'EMPLOYEE';
  const userId = scope.userId || pairing?.userId || '';
  const userName = (cloud ? pairing?.userName : session.user?.fullName) ?? '';
  const branchId = scope.branchId;

  const rate = useQuery({
    queryKey: ['new-sale', 'rate', cloud, scope.server],
    queryFn: async () => {
      if (!cloud) {
        const today = await lookupGet<{ rate: string; effectiveFrom: string } | null>(client, '/sales-orders/new-sale/rate');
        return todaysRate(today ? [today] : []);
      }
      const db = await openLocalDb();
      const rows = await db.query<{ data: string }>("SELECT data FROM records WHERE entity='exchange_rate'");
      return todaysRate(rows.map((row) => JSON.parse(row.data)));
    },
    refetchInterval: cloud ? 30_000 : false,
  });

  const boxes = useQuery({
    queryKey: ['new-sale', 'boxes', cloud, branchId, userId],
    enabled: cloud && Boolean(branchId),
    queryFn: async () => {
      const db = await openLocalDb();
      const rows = await db.query<{ data: string }>(
        `SELECT data FROM records WHERE entity='treasury_box' AND branch_id=?${role === 'ADMIN' ? '' : " AND (min_role IS NULL OR min_role<>'ADMIN')"}`, [branchId]);
      return rows.map((row) => JSON.parse(row.data) as TreasuryBox);
    },
    refetchInterval: 15_000,
  });

  return {
    lbpRate: rate.data ?? 0,
    isAdmin: role === 'ADMIN',
    canInvoice: mayInvoice(cloud ? accountRole(pairing) : role),
    userId,
    branchId,
    cloud,
    localBoxes: boxes.data,
    boxContext: { userId, userName, role, branchId },
    client,
  };
}

/** The boxes one payment may use, default first, or the reason there are none. */
export function usePaymentBoxes(currency: SaleCurrency, method: PaymentMethod) {
  const data = useNewSaleData();
  const remote = useQuery({
    queryKey: ['new-sale', 'boxes-pc', data.branchId, currency, method],
    enabled: !data.cloud && Boolean(data.branchId),
    retry: false,
    queryFn: () => lookupGet<BoxChoice[]>({ ...data.client }, '/sales-orders/new-sale/boxes', { currency, method }),
  });
  if (data.cloud)
    return data.localBoxes ? saleBoxChoices(data.localBoxes, data.boxContext, currency, method) : null;
  if (remote.error) return { problem: (remote.error as Error).message };
  return remote.data ?? null;
}
