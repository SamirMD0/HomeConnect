import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { View } from 'react-native';
import { MAX_SALE_DEPOSITS, type SaleDeposit } from '@shared/new-sale-model';
import { formatMoney } from '@shared/money-format';
import { Text } from '../components/ui/text';
import { PrimaryButton } from '../kit';
import { useLookup } from '../lookup/useLookup';
import { useOutbox } from '../offline/useOutbox';
import { busyDeposits, usableDeposits } from './deposit-model';
import { listDeposits } from './deposit-reads';

/**
 * The customer's deposits that can pay this sale. One is used only when asked.
 * They are a help, not a condition: the sale goes on when they cannot be loaded.
 */
export function SaleDeposits({ customerId, branchId, used, onChange }: {
  customerId: string; branchId: string; used: SaleDeposit[]; onChange: (deposits: SaleDeposit[]) => void;
}) {
  const { client, key, session } = useLookup();
  const deposits = useQuery({ queryKey: key('deposits', { status: 'HELD', customerId, sale: true }), queryFn: () => listDeposits(client, { status: 'HELD', customerId, page: 1 }) });
  const outbox = useOutbox(false, session.mode === 'cloud');
  const rows = usableDeposits(deposits.data?.items ?? [], { customerId, branchId, busy: busyDeposits(outbox.data ?? []) });
  // A chosen deposit that can no longer be used must still be removable.
  const gone = deposits.data ? used.filter((deposit) => !rows.some((row) => row.id === deposit.advanceId)) : [];
  const remove = (id: string) => onChange(used.filter((deposit) => deposit.advanceId !== id));

  return (
    <>
      {rows.map((row) => {
        const inUse = used.some((deposit) => deposit.advanceId === row.id);
        return (
          <Line key={row.id} text={`${row.customer.name} has a ${formatMoney(row.free, row.currency)} deposit`}>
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
      {deposits.isError ? (
        <Line text="Deposits not loaded. The sale can still be saved.">
          <PrimaryButton size="compact" variant="outline" label="Retry" onPress={() => void deposits.refetch()} />
        </Line>
      ) : null}
    </>
  );
}

const Line = ({ text, children }: { text: string; children: ReactNode }) => (
  <View className="gap-2 rounded-xl border border-border bg-muted p-3">
    <Text className="text-sm" style={{ writingDirection: 'auto' }}>{text}</Text>
    {children}
  </View>
);
