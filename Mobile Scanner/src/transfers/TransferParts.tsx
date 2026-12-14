import type { ReactNode } from 'react';
import { ArrowLeftRight } from 'lucide-react-native';
import { EmptyState } from '../components/EmptyState';
import { useSession } from '../session/SessionProvider';
import { EntityRow, displayDate } from '../kit';
import { transferStatus, unitCount, type TransferRecord } from './transfer-model';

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
