import type { ReactNode } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Check, X } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { ChoiceChips } from '../funds/FundsParts';
import { DockedBar, FormBlock, InlineError, PrimaryButton } from '../kit';
import { useDebouncedSearch } from '../lookup/FilterControls';
import { OutboxStatus } from '../offline/OutboxStatus';
import { useColors } from '../theme/ThemeProvider';
import { Pressable } from '../ui/Pressable';
import { RepairsCloudOnly } from './RepairParts';
import { deviceUnits, type ServiceJobRecord } from './repair-model';
import { SUPPLIER_LIMIT } from './repair-store';
import { useJobSuppliers, useRepairers } from './repair-lists';
import { useRepairs } from './useRepairs';

/** A page of one repair (`[id]` in its address): waits for the phone's copy, or says why it cannot open. */
export function JobPage({ title, children }: { title: string; children: (job: ServiceJobRecord, role: string) => ReactNode }) {
  return (
    <RepairsCloudOnly title={title}>
      <LoadedJob title={title}>{children}</LoadedJob>
    </RepairsCloudOnly>
  );
}
function LoadedJob({ title, children }: { title: string; children: (job: ServiceJobRecord, role: string) => ReactNode }) {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const repairs = useRepairs();
  const job = repairs.data?.find((row) => row.id === id);
  if (job) return <>{children(job, repairs.role)}</>;
  if (repairs.isError && !repairs.data)
    return <View className="p-4"><InlineError message="The repairs on this phone could not be read." onRetry={() => void repairs.refetch()} /></View>;
  if (!repairs.data) return <Text className="p-4 text-sm text-muted-foreground">Not synced yet</Text>;
  return <EmptyState title={title} message="This job is not on this phone." />;
}

export function JobHeading({ job }: { job: ServiceJobRecord }) {
  return (
    <View className="gap-0.5">
      <Text className="font-sans-bold text-lg text-foreground" style={{ writingDirection: 'auto' }}>{deviceUnits(job)}</Text>
      <Text className="font-sans-semibold text-base text-foreground" style={{ writingDirection: 'auto' }}>{job.customer.name}</Text>
    </View>
  );
}

/** A form page: the fields scroll, the one main action stays at the bottom. */
export function FormPage({ title, error, action, children }: { title: string; error: string; action: ReactNode; children: ReactNode }) {
  return (
    <>
      <Stack.Screen options={{ title }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-24 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          {children}
          {error ? <InlineError message={error} /> : null}
        </ScrollView>
        <DockedBar>{action}</DockedBar>
      </View>
    </>
  );
}

/** After saving: where the action stands on its way to the shop PC. */
export function QueuedPage({ title, rows, error }: { title: string; rows: string[]; error: string }) {
  const router = useRouter();
  return (
    <FormPage title={title} error={error} action={<PrimaryButton testID="repair-done" label="Done" icon={Check} onPress={() => router.back()} />}>
      {rows.map((row) => <OutboxStatus key={row} id={row} />)}
    </FormPage>
  );
}

export const FieldProblem = ({ message }: { message?: string }) =>
  message ? <Text accessibilityRole="alert" className="font-sans-semibold text-sm text-danger">{message}</Text> : null;

/** The admins, one tap each. The one already on the job stays readable even when no longer an admin. */
export function RepairerChoice({ label, value, current, none, onChange }: {
  label: string; value: string; current?: { id: string; fullName: string } | null; none?: string; onChange: (id: string) => void;
}) {
  const repairers = useRepairers(true);
  const listed = repairers.data ?? [];
  const admins = none && current && !listed.some((admin) => admin.id === current.id) ? [...listed, current] : listed;
  return (
    <View className="gap-2">
      <ChoiceChips label={label} options={[...(none ? [{ value: '', label: none }] : []), ...admins.map((admin) => ({ value: admin.id, label: admin.fullName }))]} value={value} onChange={onChange} />
      {repairers.isError ? <InlineError message="The admins could not be read on this phone." onRetry={() => void repairers.refetch()} /> : null}
      {repairers.data?.length === 0 ? (
        <Text className="text-sm text-amber-700">The shop PC has not sent the admins’ names yet. Update the shop PC and let this phone sync.</Text>
      ) : null}
    </View>
  );
}

/** The suppliers of the job's branch, or a name typed for one the shop does not buy from. */
export function SupplierChoice({ job, required, title, chosen, onChoose, otherName = '', onOtherName, search, onSearch, error }: {
  /** Without `onOtherName` only a real supplier will do. */
  job: ServiceJobRecord; required: boolean; title?: string; chosen: { id: string; name: string } | null; onChoose: (supplier: { id: string; name: string } | null) => void;
  otherName?: string; onOtherName?: (name: string) => void; search: string; onSearch: (text: string) => void; error?: string;
}) {
  const colors = useColors();
  const list = useJobSuppliers(job.branchId, useDebouncedSearch(search), !chosen);
  if (chosen)
    return (
      <FormBlock title="Supplier">
        <View className="flex-row items-center gap-2">
          <Text className="flex-1 font-sans-semibold text-base text-foreground" style={{ writingDirection: 'auto' }}>{chosen.name}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Change supplier" onPress={() => onChoose(null)} className="h-11 w-11 items-center justify-center rounded-full active:bg-muted">
            <X size={18} color={colors.foreground} />
          </Pressable>
        </View>
      </FormBlock>
    );
  const rows = list.data ?? [];
  return (
    <FormBlock title={title ?? (required ? 'Which supplier repairs it?' : 'Company (optional)')} hint={job.warrantyProvider ? `Warranty provider on this job: ${job.warrantyProvider}` : undefined}>
      <AppInput label="Search suppliers" hideLabel testID="repair-supplier-search" placeholder="Search supplier name or phone" value={search} onChangeText={onSearch} />
      <View className="overflow-hidden rounded-xl border border-border">
        {rows.map((supplier, index) => (
          <Pressable key={supplier.id} testID={`repair-supplier-${supplier.id}`} accessibilityRole="button" onPress={() => onChoose({ id: supplier.id, name: supplier.name })}
            className={`min-h-12 justify-center px-3 py-2 active:bg-muted ${index ? 'border-t border-border' : ''}`}>
            <Text className="font-sans-semibold text-sm text-foreground" style={{ writingDirection: 'auto' }}>{supplier.name}</Text>
            {supplier.companyName || supplier.phone ? <Text className="text-xs text-muted-foreground">{[supplier.companyName, supplier.phone].filter(Boolean).join(' · ')}</Text> : null}
          </Pressable>
        ))}
        {list.data?.length === 0 ? <Text className="p-3 text-sm text-muted-foreground">{search.trim() ? 'No supplier matches.' : 'This branch has no suppliers on this phone.'}</Text> : null}
        {rows.length === SUPPLIER_LIMIT ? <Text className="p-3 text-xs text-muted-foreground">Showing the first {SUPPLIER_LIMIT}. Search to find others.</Text> : null}
      </View>
      {list.isError ? <InlineError message="The suppliers could not be read on this phone." onRetry={() => void list.refetch()} /> : null}
      {onOtherName ? <AppInput label="Not in the list? Write the name" testID="repair-supplier-other" maxLength={200} value={otherName} onChangeText={onOtherName} /> : null}
      <FieldProblem message={error} />
    </FormBlock>
  );
}
