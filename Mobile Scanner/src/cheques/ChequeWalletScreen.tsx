import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/ui/text';
import { refreshFromUser } from '../offline/sync-status';
import { localDate } from '../lookup/filters';
import { useColors } from '../theme/ThemeProvider';
import { RowGroup } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { AdminCloudOnly, ChequeRow } from './ChequeParts';
import { dueCounts, filterCheques, type DueFilter } from './cheque-model';
import { useOwner } from './useOwner';

/** The branch's cheques as the PC's register holds them, by due date. */
export function ChequeWalletScreen() {
  return (
    <AdminCloudOnly title="Cheques">
      <Wallet />
    </AdminCloudOnly>
  );
}

function Wallet() {
  const router = useRouter(),
    colors = useColors();
  const owner = useOwner();
  const [filter, setFilter] = useState<DueFilter>('week');
  const today = localDate();
  const cheques = owner.data?.cheques ?? [];
  const counts = dueCounts(cheques, today);
  const shown = filterCheques(cheques, filter, today);
  const options: { value: DueFilter; label: string }[] = [
    { value: 'overdue', label: `Overdue ${counts.overdue}` },
    { value: 'week', label: `This week ${counts.week}` },
    { value: 'later', label: `Later ${counts.later}` },
    { value: 'all', label: `All ${counts.all}` },
  ];
  return (
    <>
      <Stack.Screen options={{ title: 'Cheques' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-8 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
      >
        <ChoiceChips label="Due" options={options} value={filter} onChange={setFilter} />
        {shown.length ? (
          <RowGroup>
            {shown.map((cheque) => (
              <ChequeRow key={cheque.id} cheque={cheque} today={today}
                onPress={() => router.push({ pathname: '/(tabs)/home/cheque/[id]', params: { id: cheque.id } })} />
            ))}
          </RowGroup>
        ) : (
          <View className="py-6">
            <Text className="text-center text-sm text-muted-foreground">{owner.data ? 'No cheques here' : 'Waiting for the shop PC'}</Text>
          </View>
        )}
      </ScrollView>
    </>
  );
}
