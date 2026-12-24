import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Stack, useRouter } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { RefreshControl, ScrollView, View } from 'react-native';
import { DockedBar, PrimaryButton } from '../kit';
import { useLookup } from '../lookup/useLookup';
import { cloudMode } from '../offline/cloud-mode';
import { refreshFromUser } from '../offline/sync-status';
import { queryKeys } from '../query/keys';
import { useColors } from '../theme/ThemeProvider';
import { addDepositRoute } from './deposit-model';
import { DepositList } from './DepositList';

/** Every customer's deposits: what the shop holds, and what became of the rest. */
export function DepositsScreen() {
  const colors = useColors(), queries = useQueryClient(), { scope, session } = useLookup(), router = useRouter();
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      if (cloudMode()) await refreshFromUser();
      await queries.invalidateQueries({ queryKey: queryKeys.scope(scope) });
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: 'Deposits' }} />
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-4 pb-8 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.primary} onRefresh={() => void refresh()} />}
      >
        <DepositList />
      </ScrollView>
      {session.can('payments.create') ? (
        <DockedBar><PrimaryButton testID="deposit-add" label="Add deposit" icon={Plus} onPress={() => router.push(addDepositRoute())} /></DockedBar>
      ) : null}
    </View>
  );
}
