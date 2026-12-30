import { featureAvailable, unavailableMessage } from '../navigation/feature-availability';
import type { ReactNode } from 'react';
import { Wrench } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import { EmptyState } from '../components/EmptyState';
import { useSession } from '../session/SessionProvider';
import { View } from 'react-native';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { EntityRow, RowGroup, StatusPill } from '../kit';
import { contactPhone } from '../lookup/filters';
import { companyOf, jobCounts, jobStatus, modelOf, statusDay, unitsOf, type ServiceJobRecord } from './repair-model';
import { useRepairs } from './useRepairs';

/** Repairs reach the phone through the cloud pairing. */
export function RepairsCloudOnly({ title, children }: { title: string; children: ReactNode }) {
  const session = useSession();
  if (!featureAvailable('repairs', { mode: session.mode, role: session.user?.role }))
    return <EmptyState title={title} message={unavailableMessage('repairs', session.mode)} />;
  return <>{children}</>;
}

/** Model and product first, then whose it is, which company has it, and the status with its day. */
export function JobRow({ job, onPress }: { job: ServiceJobRecord; onPress?: () => void }) {
  const status = jobStatus(job.status);
  const [dayLabel, day] = statusDay(job);
  const model = modelOf(job);
  const company = companyOf(job);
  const name = (job.product ?? job.manualProduct)?.name ?? 'Device';
  const product = unitsOf(job) > 1 ? `${name} × ${unitsOf(job)}` : name;
  const start = { writingDirection: 'auto', textAlign: 'left' } as const;
  return (
    <Pressable testID={`repair-${job.id}`} accessibilityRole="button" onPress={onPress} className="gap-1 bg-card px-4 py-3 active:bg-muted"
      accessibilityLabel={[model, product, job.customer.name, company, status.label, `${dayLabel} ${day}`].filter(Boolean).join(', ')}>
      <Text className="font-sans-bold text-base text-foreground" style={start}>{model ?? product}</Text>
      {model ? <Text className="text-sm text-foreground" style={start}>{product}</Text> : null}
      <Text className="font-sans-semibold text-sm text-foreground" style={start}>{job.customer.name}</Text>
      {company ? <Text className="text-sm text-foreground" style={start}>Company: {company}</Text> : null}
      <View className="mt-1 flex-row flex-wrap items-center justify-between gap-2">
        <StatusPill label={status.label} tone={status.tone} />
        <Text className="font-sans-semibold text-sm text-foreground" style={{ fontVariant: ['tabular-nums'] }}>{dayLabel} {day}</Text>
      </View>
    </Pressable>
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
