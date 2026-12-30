import { featureAvailable, unavailableMessage } from '../navigation/feature-availability';
import type { ReactNode } from 'react';
import { Wrench } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { EmptyState } from '../components/EmptyState';
import { useSession } from '../session/SessionProvider';
import { EntityRow, RowGroup, displayDate } from '../kit';
import { contactPhone } from '../lookup/filters';
import { deviceUnits, jobCounts, jobStatus, type ServiceJobRecord } from './repair-model';
import { useRepairs } from './useRepairs';

/** Repairs reach the phone through the cloud pairing. */
export function RepairsCloudOnly({ title, children }: { title: string; children: ReactNode }) {
  const session = useSession();
  if (!featureAvailable('repairs', { mode: session.mode, role: session.user?.role }))
    return <EmptyState title={title} message={unavailableMessage('repairs', session.mode)} />;
  return <>{children}</>;
}

export function JobRow({ job, onPress }: { job: ServiceJobRecord; onPress?: () => void }) {
  return (
    <EntityRow
      testID={`repair-${job.id}`}
      icon={Wrench}
      name={`${job.customer.name} · ${deviceUnits(job)}`}
      meta={[job.jobNumber, displayDate(job.serviceCreatedDate), job.serialNumber ? `S/N ${job.serialNumber}` : null].filter(Boolean).join(' · ')}
      pill={jobStatus(job.status)}
      onPress={onPress}
    />
  );
}

export const callUrl = (phone: string) => `tel:+${contactPhone(phone)}`;
export const whatsAppUrl = (phone: string) => `https://wa.me/${contactPhone(phone)}`;

/** Home entry: the branch's repairs, with open and ready counts from the phone's copy. */
export function RepairsTile() {
  const router = useRouter();
  const repairs = useRepairs();
  if (!repairs.enabled) return null;
  const counts = jobCounts(repairs.data ?? []);
  const open = counts.open + counts.ready;
  return (
    <RowGroup>
      <EntityRow
        testID="home-repairs"
        icon={Wrench}
        name="Repairs"
        meta={repairs.data ? [`${open} open`, counts.ready ? `${counts.ready} ready for pickup` : null].filter(Boolean).join(' · ') : 'Not synced yet'}
        onPress={() => router.push('/(tabs)/home/repairs')}
      />
    </RowGroup>
  );
}
