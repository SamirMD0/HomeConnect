import type { ReactNode } from 'react';
import { useRouter } from 'expo-router';
import { ArrowLeftRight } from 'lucide-react-native';
import { EmptyState } from '../components/EmptyState';
import { useSession } from '../session/SessionProvider';
import { EntityRow, RowGroup, displayDate } from '../kit';
import { transferCounts, transferStatus, unitCount, type TransferRecord } from './transfer-model';
import { useTransfers } from './useTransfers';

/** Transfers and product editing reach the shop through the cloud pairing. */
export function NeedsCloud({ title, children }: { title: string; children: ReactNode }) {
  const session = useSession();
  if (session.mode !== 'cloud') return <EmptyState title={title} message="Pair this phone with the cloud to use this." />;
  return <>{children}</>;
}

export function TransferRow({ transfer, onPress }: { transfer: TransferRecord; onPress: () => void }) {
  const units = unitCount(transfer);
  return (
    <EntityRow
      testID={`transfer-${transfer.id}`}
      icon={ArrowLeftRight}
      name={`${transfer.fromBranch.name} → ${transfer.toBranch.name}`}
      meta={[transfer.number, displayDate(transfer.createdAt), `${units} ${units === 1 ? 'unit' : 'units'}`].join(' · ')}
      pill={transferStatus(transfer.status)}
      onPress={onPress}
    />
  );
}

/** Stock tab entry: what this branch has to receive or send, from the phone's copy. */
export function TransfersTile() {
  const router = useRouter();
  const query = useTransfers();
  if (!query.enabled) return null;
  const counts = transferCounts(query.data?.transfers ?? [], query.branchId);
  const waiting = [counts.receive ? `${counts.receive} to receive` : null, counts.send ? `${counts.send} to send` : null].filter(Boolean).join(' · ');
  return (
    <RowGroup>
      <EntityRow testID="stock-transfers" icon={ArrowLeftRight} name="Transfers" meta={query.data ? waiting || 'Nothing waiting' : 'Waiting for the shop PC'}
        onPress={() => router.push('/(tabs)/stock/transfers')} />
    </RowGroup>
  );
}
