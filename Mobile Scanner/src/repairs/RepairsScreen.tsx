import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Plus, ShieldCheck } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { SearchBar } from '../components/SearchBar';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { DockedBar, PrimaryButton, RowGroup } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { JobRow, RepairsCloudOnly } from './RepairParts';
import { JOB_FILTERS, filterJobs, jobCounts, type JobFilter } from './repair-model';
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
  const repairs = useRepairs();
  const jobs = repairs.data ?? [];
  const counts = jobCounts(jobs);
  const shown = filterJobs(jobs, filter, search);
  return (
    <>
      <Stack.Screen options={{ title: 'Repairs' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
          refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
        >
          <SearchBar testID="repairs-search" value={search} onChangeText={setSearch} placeholder="Job, customer, device or serial" />
          <ChoiceChips label="Status" options={JOB_FILTERS.map((item) => ({ value: item.value, label: `${item.label} ${counts[item.value]}` }))}
            value={filter} onChange={setFilter} />
          {shown.length ? (
            <RowGroup>
              {shown.map((job) => (
                <JobRow key={job.id} job={job} onPress={() => router.push({ pathname: '/(tabs)/home/repair/[id]', params: { id: job.id } })} />
              ))}
            </RowGroup>
          ) : (
            <View className="py-6">
              <Text className="text-center text-sm text-muted-foreground">{repairs.data ? 'No repairs here' : 'Waiting for the shop PC'}</Text>
            </View>
          )}
        </ScrollView>
        <DockedBar>
          <PrimaryButton label="Warranty" icon={ShieldCheck} variant="outline" onPress={() => router.push('/(tabs)/home/warranty')} />
          <PrimaryButton testID="repairs-new" label="New repair" icon={Plus} onPress={() => router.push('/(tabs)/home/repair-new')} />
        </DockedBar>
      </View>
    </>
  );
}
