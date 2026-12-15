import { Stack, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { ScanLine, Tag } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { PrimaryButton, RowGroup, SectionHeader } from '../kit';
import { NeedsCloud } from '../transfers/TransferParts';
import { JobRow } from './CardParts';
import { jobList } from './card-model';
import { useCards } from './useCards';

/** My print requests, with where each stands at the shop, and the ways to start one. */
export function PrintRequestsScreen() {
  return (
    <NeedsCloud title="Price cards and labels">
      <Requests />
    </NeedsCloud>
  );
}

function Requests() {
  const router = useRouter(),
    colors = useColors();
  const cards = useCards();
  const jobs = cards.data ? jobList(cards.data.jobs) : [];
  return (
    <>
      <Stack.Screen options={{ title: 'My print requests' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-8 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
      >
        <View className="flex-row gap-3">
          <View className="flex-1">
            <PrimaryButton testID="print-bulk" label="Scan products" icon={ScanLine} onPress={() => router.push('/(tabs)/home/print-bulk')} />
          </View>
          <View className="flex-1">
            <PrimaryButton testID="print-needs" label={`Needs new card${cards.data?.needs.length ? ` · ${cards.data.needs.length}` : ''}`} icon={Tag} variant="outline"
              onPress={() => router.push('/(tabs)/home/cards-needed')} />
          </View>
        </View>
        <SectionHeader title="Requests" />
        {jobs.length ? (
          <RowGroup>{jobs.map((job) => <JobRow key={job.id} job={job} />)}</RowGroup>
        ) : (
          <View className="py-6">
            <Text className="text-center text-sm text-muted-foreground">{cards.data ? 'No print requests yet' : 'Waiting for the shop PC'}</Text>
          </View>
        )}
        <Text className="text-xs text-muted-foreground">Requests stay here for 30 days after the shop prints or dismisses them.</Text>
      </ScrollView>
    </>
  );
}
