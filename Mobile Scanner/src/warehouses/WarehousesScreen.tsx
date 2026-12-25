import { useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { ArrowLeftRight, Plus, Warehouse as WarehouseIcon } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { DockedBar, EntityRow, EntityRowSkeleton, InlineError, PrimaryButton, RowGroup } from '../kit';
import type { Warehouse } from '../stock/warehouse-api';
import { WarehouseForm } from './WarehouseForm';
import { PendingMoves, useWarehouses } from './WarehouseParts';

/** One warehouse as two lines: who to call, then what it holds. */
export const warehouseMeta = (row: Warehouse) =>
  [row.contact, row.phone, `${row.used} pieces${row.capacity ? ` of ${row.capacity}` : ''}`].filter(Boolean).join(' · ');

export function WarehousesScreen() {
  const router = useRouter(),
    query = useWarehouses();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <Stack.Screen options={{ title: 'Warehouses' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
          refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
          {query.isError ? <InlineError message="Could not load the warehouses." onRetry={() => void query.refetch()} /> : null}
          {!query.data && !query.isError ? (
            <View className="overflow-hidden rounded-2xl border border-border"><EntityRowSkeleton count={2} /></View>
          ) : null}
          {query.data && !query.rows.length ? <Text className="text-sm text-muted-foreground">No warehouses in this branch.</Text> : null}
          {query.rows.length ? (
            <RowGroup>
              {query.rows.map((row) => (
                <EntityRow key={row.id} testID={`warehouse-${row.id}`} icon={WarehouseIcon} stacked name={row.name} meta={warehouseMeta(row)}
                  pill={row.isActive ? { label: 'Active', tone: 'success' } : { label: 'Switched off', tone: 'neutral' }}
                  onPress={() => router.push({ pathname: '/(tabs)/stock/warehouse/[id]', params: { id: row.id } })} />
              ))}
            </RowGroup>
          ) : null}
          {query.canManage ? null : <Text className="text-xs text-muted-foreground">Adding and editing a warehouse is done by an administrator on the PC or the shop Wi-Fi.</Text>}
          <PendingMoves branchId={query.branchId} />
        </ScrollView>
        {query.rows.some((row) => row.isActive) || query.canManage ? (
          <DockedBar>
            {query.canManage ? <PrimaryButton testID="warehouse-add" label="Add" icon={Plus} variant="outline" onPress={() => setAdding(true)} /> : null}
            {query.rows.some((row) => row.isActive) ? (
              <PrimaryButton testID="warehouses-move" label="Move stock" icon={ArrowLeftRight} onPress={() => router.push('/(tabs)/stock/move')} />
            ) : null}
          </DockedBar>
        ) : null}
      </View>
      {adding ? <WarehouseForm warehouse={null} onClose={() => setAdding(false)} /> : null}
    </>
  );
}
