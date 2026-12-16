import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/ui/text';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { InlineError, RowGroup } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { NeedsCloud } from '../transfers/TransferParts';
import { ExceptionRow } from './ExceptionParts';
import { exceptionCounts, filterExceptions, type ExceptionFilter, type ExceptionKind } from './exception-model';
import { useExceptions } from './useExceptions';

/** The branch's Missing and Not sellable lists. Report from a product's screen. */
export function ExceptionsScreen() {
  return (
    <NeedsCloud title="Stock exceptions">
      <Exceptions />
    </NeedsCloud>
  );
}

function Exceptions() {
  const router = useRouter(),
    colors = useColors();
  const query = useExceptions();
  const rows = query.data ?? [];
  const counts = exceptionCounts(rows);
  const [kind, setKind] = useState<ExceptionKind>('MISSING');
  const [filter, setFilter] = useState<ExceptionFilter>('open');
  const shown = filterExceptions(rows, kind, filter);
  return (
    <>
      <Stack.Screen options={{ title: 'Stock exceptions' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-8 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
      >
        <ChoiceChips label="List" value={kind} onChange={setKind}
          options={[{ value: 'MISSING', label: `Missing ${counts.missing}` }, { value: 'NOT_SELLABLE', label: `Not sellable ${counts.notSellable}` }]} />
        <ChoiceChips label="Status" value={filter} onChange={setFilter} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }]} />
        {kind === 'MISSING' && counts.overdue ? <InlineError message={`${counts.overdue} missing ${counts.overdue === 1 ? 'entry is' : 'entries are'} older than 7 days`} /> : null}
        {shown.length ? (
          <RowGroup>
            {shown.map((row) => (
              <ExceptionRow key={row.id} row={row} onPress={() => router.push({ pathname: '/(tabs)/stock/exception/[id]', params: { id: row.id } })} />
            ))}
          </RowGroup>
        ) : (
          <View className="py-6">
            <Text className="text-center text-sm text-muted-foreground">{query.data ? 'Nothing here' : 'Not synced yet'}</Text>
          </View>
        )}
        <Text className="text-center text-xs text-muted-foreground">Report from a product: Report missing or Not sellable.</Text>
      </ScrollView>
    </>
  );
}
