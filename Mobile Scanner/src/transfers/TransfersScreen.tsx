import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Plus } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { DockedBar, PrimaryButton, RowGroup } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { NeedsCloud, TransferRow } from './TransferParts';
import { TRANSFER_FILTERS, filterTransfers, transferCounts, type TransferFilter } from './transfer-model';
import { useTransfers } from './useTransfers';

/** The branch's transfers as the PC holds them: open ones, and those closed in the last 90 days. */
export function TransfersScreen() {
  return (
    <NeedsCloud title="Transfers">
      <Transfers />
    </NeedsCloud>
  );
}

function Transfers() {
  const router = useRouter(),
    colors = useColors();
  const query = useTransfers();
  const transfers = query.data?.transfers ?? [];
  const counts = transferCounts(transfers, query.branchId);
  const [chosen, setFilter] = useState<TransferFilter | null>(null);
  // Start on what needs doing.
  const filter = chosen ?? (counts.receive ? 'receive' : counts.send ? 'send' : 'all');
  const shown = filterTransfers(transfers, filter, query.branchId);
  return (
    <>
      <Stack.Screen options={{ title: 'Transfers' }} />
      <View className="flex-1 bg-background">
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
          refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
        >
          <ChoiceChips label="Status" options={TRANSFER_FILTERS.map((item) => ({ value: item.value, label: `${item.label} ${counts[item.value]}` }))}
            value={filter} onChange={setFilter} />
          {shown.length ? (
            <RowGroup>
              {shown.map((transfer) => (
                <TransferRow key={transfer.id} transfer={transfer}
                  onPress={() => router.push({ pathname: '/(tabs)/stock/transfer/[id]', params: { id: transfer.id } })} />
              ))}
            </RowGroup>
          ) : (
            <View className="py-6">
              <Text className="text-center text-sm text-muted-foreground">{query.data ? 'No transfers here' : 'Waiting for the shop PC'}</Text>
            </View>
          )}
        </ScrollView>
        <DockedBar>
          <PrimaryButton testID="transfers-new" label="New transfer" icon={Plus} onPress={() => router.push('/(tabs)/stock/transfer-new')} />
        </DockedBar>
      </View>
    </>
  );
}
