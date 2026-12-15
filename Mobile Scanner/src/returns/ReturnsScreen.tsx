import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/ui/text';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { RowGroup } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { NeedsCloud } from '../transfers/TransferParts';
import { RETURN_FILTERS, filterCounts, filterList, returnList, type ReturnFilter } from './return-model';
import { ReturnRow } from './ReturnParts';
import { useReturns } from './useReturns';

/** The branch's returns and return requests: the last 90 days, plus anything still waiting for an admin. */
export function ReturnsScreen() {
  return (
    <NeedsCloud title="Returns">
      <Returns />
    </NeedsCloud>
  );
}

function Returns() {
  const router = useRouter(),
    colors = useColors();
  const query = useReturns();
  const items = query.data ? returnList(query.data.returns, query.data.requests) : [];
  const counts = filterCounts(items);
  const [chosen, setFilter] = useState<ReturnFilter | null>(null);
  // Start on what is waiting.
  const filter = chosen ?? (counts.waiting ? 'waiting' : 'all');
  const shown = filterList(items, filter);
  return (
    <>
      <Stack.Screen options={{ title: 'Returns' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-8 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
      >
        <ChoiceChips label="Status" options={RETURN_FILTERS.map((item) => ({ value: item.value, label: `${item.label} ${counts[item.value]}` }))}
          value={filter} onChange={setFilter} />
        {shown.length ? (
          <RowGroup>
            {shown.map((item) => (
              <ReturnRow key={item.key} item={item}
                onPress={() => router.push({ pathname: '/(tabs)/home/return/[id]', params: { id: item.id, kind: item.kind } })} />
            ))}
          </RowGroup>
        ) : (
          <View className="py-6">
            <Text className="text-center text-sm text-muted-foreground">{query.data ? 'No returns here' : 'Waiting for the shop PC'}</Text>
          </View>
        )}
        <Text className="text-xs text-muted-foreground">Start a return from a sale: open the sale and press Return.</Text>
      </ScrollView>
    </>
  );
}
