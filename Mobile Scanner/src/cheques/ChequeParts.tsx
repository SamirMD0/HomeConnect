import type { ReactNode } from 'react';
import { Landmark } from 'lucide-react-native';
import { EmptyState } from '../components/EmptyState';
import { useSession } from '../session/SessionProvider';
import { EntityRow, displayDate } from '../kit';
import { fundsMoney } from '../funds/FundsParts';
import { chequeStatus, type ChequeRecord, type DueCheque } from './cheque-model';

/** Cheques and the owner view are on cloud-paired admin phones only (the PC shows them to admins only). */
export function AdminCloudOnly({ title, children }: { title: string; children: ReactNode }) {
  const session = useSession();
  if (session.mode !== 'cloud') return <EmptyState title={title} message="Pair this phone with the cloud to see this." />;
  if (session.cloudPairing?.role !== 'ADMIN') return <EmptyState title={title} message="Only administrators see this." />;
  return <>{children}</>;
}

export function ChequeRow({ cheque, today, onPress }: { cheque: ChequeRecord | DueCheque; today: string; onPress?: () => void }) {
  const status = chequeStatus(cheque.status);
  const party = 'customer' in cheque ? cheque.customer?.name ?? cheque.supplier?.name ?? cheque.partyName : cheque.partyName;
  const late = ['ON_HAND', 'DEPOSITED', 'ISSUED'].includes(cheque.status) && cheque.dueDate < today;
  return (
    <EntityRow
      testID={`cheque-${cheque.id}`}
      icon={Landmark}
      name={party}
      meta={[`${cheque.bankName} ${cheque.number}`, `${late ? 'Overdue · ' : 'Due '}${displayDate(cheque.dueDate)}`, cheque.direction === 'OUT' ? 'Written' : null].filter(Boolean).join(' · ')}
      amount={fundsMoney(cheque.amount, cheque.currency)}
      pill={late ? { label: status.label, tone: 'danger' } : status}
      onPress={onPress}
    />
  );
}
