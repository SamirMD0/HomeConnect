import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import type { DepositRow } from '@shared/deposits';
import { MAX_SALE_DEPOSITS, type SaleDeposit } from '@shared/new-sale-model';
import { formatMoney } from '@shared/money-format';
import { Text } from '../components/ui/text';
import { PrimaryButton } from '../kit';
import { useLookup } from '../lookup/useLookup';
import { useOutbox } from '../offline/useOutbox';
import { lostDeposits } from '../sales/new-sale-phone';
import { busyDeposits, depositOffer, usableDeposits } from './deposit-model';
import { listDeposits } from './deposit-reads';

/** The customer's deposits a sale may use now. `rows` is undefined until they are loaded. */
export function useSaleDeposits(customerId: string | null, branchId: string): { rows: DepositRow[] | undefined; failed: boolean; retry: () => void } {
  const { client, key, session } = useLookup();
  const deposits = useQuery({
    queryKey: key('deposits', { status: 'HELD', customerId, sale: true }), enabled: Boolean(customerId),
    queryFn: () => listDeposits(client, { status: 'HELD', customerId: customerId!, page: 1 }),
  });
  const outbox = useOutbox(false, session.mode === 'cloud');
  const rows = customerId && deposits.data ? usableDeposits(deposits.data.items, { customerId, branchId, busy: busyDeposits(outbox.data ?? []) }) : undefined;
  return { rows, failed: deposits.isError, retry: () => void deposits.refetch() };
}

/**
 * The customer's deposits that can pay this sale. One is used only when asked.
 * They are a help, not a condition: the sale goes on when they cannot be loaded.
 */
export function SaleDeposits({ available: { rows, failed, retry }, used, onChange }: {
  available: ReturnType<typeof useSaleDeposits>; used: SaleDeposit[]; onChange: (deposits: SaleDeposit[]) => void;
}) {
  // A chosen deposit that can no longer be used must still be removable.
  const gone = lostDeposits({ deposits: used }, rows);
  const remove = (id: string) => onChange(used.filter((deposit) => deposit.advanceId !== id));

  return (
    <>
      {(rows ?? []).map((row) => {
        const inUse = used.some((deposit) => deposit.advanceId === row.id);
        return (
          <Line key={row.id} text={depositOffer(row)}>
            {inUse
              ? <PrimaryButton testID={`sale-deposit-remove-${row.id}`} size="compact" variant="outline" label="Remove" onPress={() => remove(row.id)} />
              : <PrimaryButton testID={`sale-deposit-use-${row.id}`} size="compact" label="Use it" disabled={used.length >= MAX_SALE_DEPOSITS}
                  onPress={() => onChange([...used, { advanceId: row.id, currency: row.currency, free: row.free }])} />}
          </Line>
        );
      })}
      {gone.map((deposit) => (
        <Line key={deposit.advanceId} text={`The ${formatMoney(deposit.free, deposit.currency)} deposit can no longer be used.`}>
          <PrimaryButton size="compact" variant="outline" label="Remove" onPress={() => remove(deposit.advanceId)} />
        </Line>
      ))}
      {failed ? (
        <Line text="Deposits not loaded. The sale can still be saved.">
          <PrimaryButton size="compact" variant="outline" label="Retry" onPress={retry} />
        </Line>
      ) : null}
    </>
  );
}

const Line = ({ text, children }: { text: string; children: ReactNode }) => (
  <View className="gap-2 rounded-xl border border-border bg-muted p-3">
    <Text className="text-sm" style={{ writingDirection: 'ltr' }}>{text}</Text>
    {children}
  </View>
);
