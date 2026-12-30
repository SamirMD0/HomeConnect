import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Plus, ShieldCheck, SlidersHorizontal } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { SearchBar } from '../components/SearchBar';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { ChoiceChip, DockedBar, FilterSheet, InlineError, PrimaryButton, RowGroup, StatusChips } from '../kit';
import { JobRow, RepairsCloudOnly } from './RepairParts';
import { JOB_FILTERS, NO_CHOICES, RECEIVED_LABELS, WARRANTY_LABELS, chooseJobs, companiesOf, filterJobs, jobCounts, type JobChoices, type JobFilter } from './repair-model';
import { useRepairs } from './useRepairs';

/** The branch's repair jobs as the PC holds them: open ones, and those closed in the last 90 days. */
export function RepairsScreen() {
  return (
    <RepairsCloudOnly title="Repairs">
      <Repairs />
    </RepairsCloudOnly>
  );
}

function Repairs() {
  const router = useRouter(),
    colors = useColors();
  const params = useLocalSearchParams<{ filter?: string }>();
  const initial = JOB_FILTERS.some((item) => item.value === params.filter) ? (params.filter as JobFilter) : 'open';
  const [filter, setFilter] = useState<JobFilter>(initial);
  const [search, setSearch] = useState('');
  const [choices, setChoices] = useState<JobChoices>(NO_CHOICES);
  const [choosing, setChoosing] = useState(false);
  const repairs = useRepairs();
  const all = repairs.data ?? [];
  // The counts on the status chips follow the other filters, so a number always matches its list.
  const jobs = chooseJobs(all, choices);
  const on = ([
    ['company', choices.company && `Company: ${choices.company}`], ['warranty', choices.warranty && WARRANTY_LABELS[choices.warranty as keyof typeof WARRANTY_LABELS]],
    ['received', choices.received && `Received: ${RECEIVED_LABELS[choices.received]}`],
  ] as [keyof JobChoices, string][]).filter(([, label]) => label);
  const counts = jobCounts(jobs);
  const shown = filterJobs(jobs, filter, search);
  return (
    <>
      <Stack.Screen options={{ title: 'Repairs' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 px-4 pb-24 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
          refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
        >
          <SearchBar testID="repairs-search" value={search} onChangeText={setSearch} placeholder="Model, product, customer or serial" />
          <StatusChips chips={JOB_FILTERS.map((item) => ({ value: item.value, label: item.label, count: counts[item.value] }))} value={filter} onChange={setFilter} />
          <View className="flex-row flex-wrap items-center gap-2">
            <PrimaryButton testID="repairs-filter" size="compact" variant="outline" icon={SlidersHorizontal} label={on.length ? `Filters (${on.length})` : 'Filters'} onPress={() => setChoosing(true)} />
            {on.map(([key, label]) => <ChoiceChip key={key} label={label} selected onRemove={() => setChoices({ ...choices, [key]: '' })} />)}
          </View>
          {repairs.isError ? <InlineError message="The repairs on this phone could not be read." onRetry={() => void repairs.refetch()} /> : null}
          {shown.length ? (
            <RowGroup>
              {shown.map((job) => (
                <JobRow key={job.id} job={job} onPress={() => router.push({ pathname: '/(tabs)/home/repair/[id]', params: { id: job.id } })} />
              ))}
            </RowGroup>
          ) : (
            <View className="py-6">
              <Text className="text-center text-sm text-muted-foreground">{!repairs.data ? 'Not synced yet' : on.length || search.trim() ? 'No repairs match these filters' : 'No repairs here'}</Text>
            </View>
          )}
        </ScrollView>
        <FilterSheet visible={choosing} onClose={() => setChoosing(false)} title="Filter repairs" values={choices} defaults={NO_CHOICES} onApply={(next) => setChoices(next as JobChoices)}
          sections={[
            { key: 'company', title: 'Company', searchable: true, options: [{ value: '', label: 'Any company' }, ...companiesOf(all).map((name) => ({ value: name, label: name }))] },
            { key: 'warranty', title: 'Warranty', options: [{ value: '', label: 'Any' }, ...Object.entries(WARRANTY_LABELS).map(([value, label]) => ({ value, label }))] },
            { key: 'received', title: 'Received', options: [{ value: '', label: 'Any time' }, ...(['7', '30', 'older'] as const).map((value) => ({ value, label: RECEIVED_LABELS[value] }))] },
          ]} />
        <DockedBar>
          <PrimaryButton label="Warranty" icon={ShieldCheck} variant="outline" onPress={() => router.push('/(tabs)/home/warranty')} />
          <PrimaryButton testID="repairs-new" label="New repair" icon={Plus} onPress={() => router.push('/(tabs)/home/repair-new')} />
        </DockedBar>
      </View>
    </>
  );
}
