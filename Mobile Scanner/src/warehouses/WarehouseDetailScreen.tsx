import { useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Pencil } from 'lucide-react-native';
import { SearchBar } from '../components/SearchBar';
import { Text } from '../components/ui/text';
import { DockedBar, EntityRow, InfoRows, InlineError, PrimaryButton, RowGroup, SectionHeader, StatusPill } from '../kit';
import { useDebouncedSearch } from '../lookup/FilterControls';
import { useLookup, useLookupPages } from '../lookup/useLookup';
import { warehouseMoves, warehouseProducts } from '../stock/warehouse-api';
import { WarehouseForm } from './WarehouseForm';
import { MoveHistory, useWarehouses } from './WarehouseParts';

const PAGE = 25;

export function WarehouseDetailScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>(),
    router = useRouter(),
    { client, key, session } = useLookup(),
    warehouses = useWarehouses();
  const warehouse = warehouses.data?.find((row) => row.id === id);
  const [search, setSearch] = useState(''),
    term = useDebouncedSearch(search),
    [editing, setEditing] = useState(false);
  const products = useLookupPages(key('warehouse-products', { id, search: term }), async (page) => {
    const found = await warehouseProducts(client, id, { search: term, page, pageSize: PAGE });
    return { items: found.items, nextPage: found.page * found.pageSize < found.total ? found.page + 1 : undefined };
  }, Boolean(id && client.baseUrl));
  const moves = useQuery({ queryKey: key('warehouse-moves', { id }), queryFn: () => warehouseMoves(client, { warehouseId: id, pageSize: 20 }), enabled: Boolean(id && client.baseUrl) });
  const items = products.data?.pages.flatMap((page) => page.items) ?? [];
  const refresh = () => {
    void warehouses.refetch();
    void products.refetch();
    void moves.refetch();
  };

  return (
    <>
      <Stack.Screen options={{ title: warehouse?.name ?? 'Warehouse' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4"
          contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
          refreshControl={<RefreshControl refreshing={products.isRefetching} onRefresh={refresh} />}>
          {warehouses.isError ? <InlineError message="Could not load the warehouse." onRetry={refresh} /> : null}
          {warehouses.data && !warehouse ? <Text className="text-sm text-muted-foreground">This warehouse is not in this branch.</Text> : null}
          {warehouse ? (
            <>
              <Text className="font-sans-bold text-lg" style={{ writingDirection: 'auto', textAlign: 'left' }}>{warehouse.name}</Text>
              <View className="flex-row">
                <StatusPill label={warehouse.isActive ? 'Active' : 'Switched off'} tone={warehouse.isActive ? 'success' : 'neutral'} />
              </View>
              <InfoRows rows={[
                ['Contact', warehouse.contact],
                ['Phone', warehouse.phone],
                ['Capacity', warehouse.capacity ? String(warehouse.capacity) : null],
                ['Used', `${warehouse.used} pieces`],
              ]} />
            </>
          ) : null}
          <SectionHeader title="Products" />
          <SearchBar label="Search this warehouse" value={search} onChangeText={setSearch} placeholder="Name, model or barcode" />
          {products.isError ? <InlineError message="Could not load the products." onRetry={() => void products.refetch()} /> : null}
          {products.isPending && !products.isError ? <Text className="text-sm text-muted-foreground">Loading…</Text> : null}
          {products.data && !items.length ? <Text className="text-sm text-muted-foreground">{term ? 'Nothing matches.' : 'This warehouse is empty.'}</Text> : null}
          {items.length ? (
            <RowGroup>
              {items.map((item) => (
                <EntityRow key={item.productId} stacked name={item.name} meta={item.model ?? item.sku ?? undefined}
                  amount={`${item.quantity} here · ${item.branchTotal} in branch`}
                  onPress={() => router.push({ pathname: '/(tabs)/stock/move', params: { productId: item.productId, productName: item.name, from: id } })} />
              ))}
            </RowGroup>
          ) : null}
          {products.hasNextPage ? (
            <PrimaryButton label="Show more" variant="outline" size="compact" loading={products.isFetchingNextPage} onPress={() => void products.fetchNextPage()} />
          ) : null}
          <SectionHeader title="Recent moves" />
          {moves.isError ? <InlineError message="Could not load the moves." onRetry={() => void moves.refetch()} /> : null}
          {moves.data ? <MoveHistory moves={moves.data.items} /> : null}
          {session.mode === 'cloud' ? <Text className="text-xs text-muted-foreground">Figures are from the last sync.</Text> : null}
        </ScrollView>
        {warehouse?.isActive || (warehouse && warehouses.canManage) ? (
          <DockedBar>
            {warehouses.canManage ? <PrimaryButton testID="warehouse-edit" label="Edit" icon={Pencil} variant="outline" onPress={() => setEditing(true)} /> : null}
            {warehouse.isActive ? (
              <PrimaryButton testID="warehouse-move" label="Move stock" icon={ArrowLeftRight} onPress={() => router.push({ pathname: '/(tabs)/stock/move', params: { from: id } })} />
            ) : null}
          </DockedBar>
        ) : null}
      </View>
      {editing && warehouse ? <WarehouseForm warehouse={warehouse} onClose={() => setEditing(false)} /> : null}
    </>
  );
}
