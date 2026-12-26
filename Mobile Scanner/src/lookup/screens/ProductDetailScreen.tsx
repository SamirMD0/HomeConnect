import { useState } from 'react';
import { productCode } from '../../lib/product-code';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Image, Modal, RefreshControl, ScrollView, View, useWindowDimensions } from 'react-native';
import { ArrowLeftRight, ClipboardList, PackageOpen, Pencil, SlidersHorizontal, Warehouse, X } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import type { ProductRead } from '@shared/lookup-contracts';
import { getProduct, getInventory, listMovements } from '../../api/catalog-api';
import { queryKeys } from '../../query/keys';
import { useLookup, useLookupPages } from '../useLookup';
import { NoPhoto, ProductImage, useProductPhoto } from '../../components/ui/product-image';
import { Text } from '../../components/ui/text';
import { Pressable } from '../../ui/Pressable';
import { useColors } from '../../theme/ThemeProvider';
import { cn } from '../../lib/utils';
import {
  ActionRow,
  Collapsible,
  EntityRowSkeleton,
  HeroChips,
  InlineError,
  MoneyHero,
  PlainRows,
  SectionHeader,
  StatusPill,
  displayDate,
  toneClasses,
  type RowAction,
} from '../../kit';
import { PriceCardBlock } from '../../cards/CardParts';
import { ProductExceptionBlock } from '../../exceptions/ExceptionParts';
import { branchStockSummary, productBranchQuantities, productExtraStock, movementLine, pricingReason, shelfPrice, stockGauge, stockPill } from '../../stock/stock-model';
import { BranchPlaceLines } from '../../stock/PlaceField';
import { usePlaces } from '../../stock/places';
import { useFeature } from '../../navigation/useFeature';

/**
 * One product: photo (tap to zoom), the cash price as the hero with the
 * installment figures as chips, a closed Price breakdown, the stock block with
 * a gauge against the reorder level, actions, one-line movements (reason on
 * tap) and a closed Info block. Every figure is the PC's.
 */
export function ProductDetailScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>(),
    { client, key, scope, session } = useLookup(),
    router = useRouter(),
    colors = useColors();
  const { width, height } = useWindowDimensions();
  const [zoom, setZoom] = useState(false),
    [openMovement, setOpenMovement] = useState<string | null>(null);
  const product = useQuery({ queryKey: queryKeys.product(scope, id), queryFn: () => getProduct(client, id), enabled: Boolean(id) });
  const inventory = useQuery({ queryKey: key('product-inventory', { id }), queryFn: () => getInventory(client, id), enabled: Boolean(id) });
  const movements = useLookupPages(key('product-movements', { id }), (page) => listMovements(client, id, page), Boolean(id));
  const data = product.data,
    stock = inventory.data?.product;
  const currency = data?.priceCurrency ?? 'USD';
  const pricing = data?.pricing;
  const lines = (movements.data?.pages.flatMap((page) => page.items) ?? []).map(movementLine);
  const photo = Math.min(width, 760) - 32;

  const available = useFeature();
  const places = usePlaces(data?.trackStock ? id : null, session.branch.selected?.id);
  const actions: RowAction[] = [
    ...(stock?.trackStock && available('adjust')
      ? [{ label: 'Adjust', icon: SlidersHorizontal, onPress: () => router.push({ pathname: '/(tabs)/stock/adjust/[id]', params: { id } }) }]
      : []),
    // Counting corrects totals, which the PC allows administrators only.
    ...(available('count') ? [{ label: 'Count', icon: ClipboardList, tone: 'neutral' as const, onPress: () => router.push({ pathname: '/(tabs)/stock/count', params: { productId: id } }) }] : []),
    ...(available('receive') ? [{ label: 'Receive', icon: PackageOpen, tone: 'neutral' as const, onPress: () => router.push({ pathname: '/(tabs)/stock/receive', params: { productId: id } }) }] : []),
    ...(session.mode === 'cloud' && data?.trackStock
      ? [{ label: 'Transfer', icon: ArrowLeftRight, tone: 'neutral' as const,
          onPress: () => router.push({ pathname: '/(tabs)/stock/transfer-new', params: { productId: id, productName: data.name } }) }]
      : []),
    ...(places.status === 'ready' && data
      ? [{ label: 'Move', icon: Warehouse, tone: 'neutral' as const,
          onPress: () => router.push({ pathname: '/(tabs)/stock/move', params: { productId: id, productName: data.name } }) }]
      : []),
    // Editing details, price and cost is for administrators only, as on the PC.
    ...(session.mode === 'cloud' && session.cloudPairing?.role === 'ADMIN'
      ? [{ label: 'Edit', icon: Pencil, tone: 'neutral' as const, onPress: () => router.push({ pathname: '/(tabs)/stock/product-edit/[id]', params: { id } }) }]
      : []),
  ];
  // The branches this user may see, as the phone's copy holds them (staff: their own).
  const branches = (data && productBranchQuantities(data)) ?? [];
  // Sellable units in the selected branch: a report can never take more.
  const selectedBranchId = session.branch.selected?.id;
  // In the cloud copy stockQuantity is already the selected branch's figure, so the
  // title names that branch; the list below it shows every visible branch and the total.
  const branchNames = Object.fromEntries(session.branch.branches.map((branch) => [branch.id, branch.name]));
  const branchSummary = branchStockSummary(branches, selectedBranchId, branchNames, data ? productExtraStock(data, session.user?.role === 'ADMIN') : {});
  const selectedRow = branchSummary?.rows.find((row) => row.selected);
  const stockTitle = branches.length <= 1 ? 'Stock' : selectedRow ? `Stock · ${selectedRow.name}` : 'Stock · all branches';
  const sellableHere = branches.find((branch) => branch.branchId === selectedBranchId)?.quantity ?? (branches.length === 1 ? branches[0]!.quantity : null);

  const pill = data ? stockPill({ stockStatus: stock?.stockStatus ?? data.stockStatus, stockQuantity: stock?.stockQuantity ?? data.stockQuantity, trackStock: stock?.trackStock ?? data.trackStock }) : undefined;
  const gauge = stock ? stockGauge(stock.stockQuantity, stock.lowStockThreshold) : undefined;

  return (
    <>
      <Stack.Screen options={{ title: data ? productCode(data) || 'Product' : 'Product' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-28 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={
          <RefreshControl
            refreshing={product.isRefetching || inventory.isRefetching}
            onRefresh={() => {
              void product.refetch();
              void inventory.refetch();
              void movements.refetch();
            }}
          />
        }
      >
        {product.isError ? <InlineError message={product.error?.message ?? 'Product not loaded'} onRetry={() => void product.refetch()} /> : null}
        {!data && !product.isError ? (
          <View className="overflow-hidden rounded-2xl border border-border">
            <EntityRowSkeleton count={3} />
          </View>
        ) : null}
        {data ? (
          <>
            <ProductHeader product={data} width={photo} onZoom={() => setZoom(true)} />

            <MoneyHero label="Cash price" value={shelfPrice(data) ?? '—'}>
              {pricing && !pricing.pricingAvailable && pricing.reason ? <Text className="text-[13px] text-muted-foreground">{pricingReason(pricing.reason)}</Text> : null}
              <HeroChips
                chips={[
                  ...(pricing?.installmentPrice ? [{ label: `Installments ${formatMoney(pricing.installmentPrice, currency)}`, tone: 'brand' as const }] : []),
                  ...(pricing?.monthlyPayment
                    ? [{ label: `${formatMoney(pricing.monthlyPayment, currency)}/mo${pricing.installmentMonths ? ` × ${pricing.installmentMonths}` : ''}` }]
                    : []),
                ]}
              />
            </MoneyHero>
            <Collapsible title="Price breakdown" testID="price-breakdown">
              <PlainRows
                rows={[
                  ['Excluding VAT', pricing?.cashPriceExVat ? formatMoney(pricing.cashPriceExVat, currency) : null],
                  ['VAT', pricing?.vatAmount ? `${formatMoney(pricing.vatAmount, currency)}${pricing.taxRatePercent ? ` (${pricing.taxRatePercent}%)` : ''}` : null],
                  ['Including VAT', pricing?.cashPriceIncVat ? formatMoney(pricing.cashPriceIncVat, currency) : null],
                  ['List price', data.price ? formatMoney(data.price, currency) : null],
                  ['Discount', data.discount && Number(data.discount) ? formatMoney(data.discount, currency) : null],
                  ['Currency', currency],
                ]}
              />
            </Collapsible>

            {session.mode === 'cloud' ? <PriceCardBlock productId={data.id} productName={data.name} status={data.cardStatus} /> : null}

            <View className="gap-3 rounded-3xl border border-border bg-card p-4">
              <View className="flex-row items-center justify-between">
                <Text className="font-sans-semibold text-sm text-muted-foreground">{stockTitle}</Text>
                {pill ? <StatusPill label={pill.label} tone={pill.tone} /> : null}
              </View>
              {inventory.isError ? (
                <InlineError message="Stock not loaded" onRetry={() => void inventory.refetch()} />
              ) : stock ? (
                <>
                  <Text className="font-sans-extrabold text-4xl" style={{ fontVariant: ['tabular-nums'], lineHeight: 44 }}>
                    {stock.trackStock ? (branches.length > 1 && selectedRow ? selectedRow.quantity : stock.stockQuantity) : '—'}
                  </Text>
                  {stock.trackStock && gauge ? (
                    <View className="gap-1.5">
                      <View accessible={false} className="h-3 overflow-hidden rounded-full bg-muted">
                        <View className={cn('h-full rounded-full', toneClasses[pill?.tone ?? 'success'].bar)} style={{ width: `${Math.round(gauge.fill * 100)}%` }} />
                        {gauge.marker !== undefined ? (
                          <View className="absolute top-0 h-full w-0.5 bg-foreground/60" style={{ left: `${gauge.marker * 100}%` }} />
                        ) : null}
                      </View>
                      <Text className="text-[13px] text-muted-foreground">
                        {stock.lowStockThreshold ? `Reorder at ${stock.lowStockThreshold}` : 'No reorder level'}
                      </Text>
                    </View>
                  ) : (
                    <Text className="text-[13px] text-muted-foreground">Stock not tracked</Text>
                  )}
                  {stock.trackStock && branches.length ? (
                    <View testID="branch-quantities" className="gap-1.5 border-t border-border pt-3">
                      {(branchSummary?.rows ?? []).map((branch) => (
                        <View key={branch.branchId} className="gap-1">
                          <View className="flex-row items-center justify-between gap-3">
                            <Text className={cn('min-w-0 flex-1 text-sm', branch.selected && 'font-sans-bold')} style={{ writingDirection: 'auto', textAlign: 'left' }}>{branch.name}</Text>
                            <Text className="font-sans-bold text-sm" style={{ fontVariant: ['tabular-nums'] }}>{branch.quantity}</Text>
                          </View>
                          {branch.closed ? null : <BranchPlaceLines productId={data.id} branchId={branch.branchId} />}
                        </View>
                      ))}
                      {branchSummary && branchSummary.unassigned > 0 ? (
                        <View className="flex-row items-center justify-between gap-3">
                          <Text className="min-w-0 flex-1 text-sm text-muted-foreground">Not in a branch</Text>
                          <Text className="font-sans-semibold text-sm" style={{ fontVariant: ['tabular-nums'] }}>{branchSummary.unassigned}</Text>
                        </View>
                      ) : null}
                      {branchSummary && branchSummary.inTransit > 0 ? (
                        <View className="flex-row items-center justify-between gap-3">
                          <Text className="min-w-0 flex-1 text-sm text-muted-foreground">In transit</Text>
                          <Text className="font-sans-semibold text-sm" style={{ fontVariant: ['tabular-nums'] }}>{branchSummary.inTransit}</Text>
                        </View>
                      ) : null}
                      {branchSummary && (branches.length > 1 || branchSummary.unassigned > 0) ? (
                        <View className="flex-row items-center justify-between gap-3 border-t border-border pt-1.5">
                          <Text className="min-w-0 flex-1 font-sans-semibold text-sm">Total</Text>
                          <Text className="font-sans-bold text-sm" style={{ fontVariant: ['tabular-nums'] }}>{branchSummary.total}</Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </>
              ) : (
                <EntityRowSkeleton count={1} />
              )}
            </View>

            <ActionRow actions={actions} />

            {session.mode === 'cloud' && data.trackStock ? <ProductExceptionBlock productId={data.id} productName={data.name} sellable={sellableHere} /> : null}

            <SectionHeader title="Movements" />
            {movements.isError && !lines.length ? (
              <InlineError message="Movements not loaded" onRetry={() => void movements.refetch()} />
            ) : movements.isPending ? (
              <View className="overflow-hidden rounded-2xl border border-border">
                <EntityRowSkeleton count={3} />
              </View>
            ) : lines.length === 0 ? (
              <Text className="py-4 text-center text-sm text-muted-foreground">No movements yet</Text>
            ) : (
              <View className="overflow-hidden rounded-2xl border border-border bg-card">
                {lines.map((line, index) => {
                  const open = openMovement === line.id;
                  return (
                    <Pressable
                      key={line.id}
                      testID={`movement-${line.id}`}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: open }}
                      accessibilityLabel={`${line.change} ${line.label}, ${displayDate(line.date)}, ${line.fromTo}`}
                      onPress={() => setOpenMovement(open ? null : line.id)}
                      className={cn('gap-1 px-4 py-3 active:bg-muted', index > 0 && 'border-t border-border')}
                    >
                      <View className="flex-row items-center gap-2">
                        <Text className={cn('w-12 font-sans-bold text-sm', toneClasses[line.tone].text)} style={{ fontVariant: ['tabular-nums'] }}>
                          {line.change}
                        </Text>
                        <Text numberOfLines={1} className="min-w-0 flex-1 text-sm">
                          {line.label}
                          <Text className="text-sm text-muted-foreground">{` · ${displayDate(line.date)}`}</Text>
                        </Text>
                        <Text className="text-sm text-muted-foreground" style={{ fontVariant: ['tabular-nums'] }}>
                          {line.fromTo}
                        </Text>
                      </View>
                      {open && line.reason ? (
                        <Text className="pl-14 text-[13px] text-muted-foreground" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                          {line.reason}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
                {movements.hasNextPage ? (
                  <Pressable accessibilityRole="button" onPress={() => void movements.fetchNextPage()} className="min-h-12 items-center justify-center border-t border-border active:bg-muted">
                    <Text className="font-sans-semibold text-sm text-primary">{movements.isFetchingNextPage ? 'Loading…' : 'Show more'}</Text>
                  </Pressable>
                ) : null}
              </View>
            )}

            <Collapsible title="Info" testID="product-info">
              <PlainRows
                rows={[
                  ['Brand', data.brand],
                  ['Category', data.categoryPath],
                  ['SKU', data.sku],
                  ['Barcode', data.barcode],
                  ['Status', data.isActive ? 'Active' : 'Archived'],
                  ['Notes', data.notes],
                ]}
              />
            </Collapsible>
          </>
        ) : null}
      </ScrollView>

      {data ? (
        <Modal visible={zoom} transparent animationType="fade" onRequestClose={() => setZoom(false)}>
          <View className="flex-1 items-center justify-center bg-black/90">
            <ProductImage product={data} size={Math.min(width, height) - 24} className="rounded-none" />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close photo"
              onPress={() => setZoom(false)}
              style={{ position: 'absolute', top: 40, right: 16 }}
              className="h-12 w-12 items-center justify-center rounded-full bg-white/15"
            >
              <X size={24} color={colors.white ?? '#fff'} />
            </Pressable>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

/**
 * Large photo (tap to zoom) only when a photo actually loads; otherwise, or
 * when it fails (missing file, cloud copy), a compact row: icon tile beside
 * the name, SKU and model.
 */
function ProductHeader({ product, width, onZoom }: { product: ProductRead; width: number; onZoom: () => void }) {
  const photo = useProductPhoto(product);
  const title = (
    <View className="min-w-0 flex-1 gap-1">
      <Text accessibilityRole="header" className="font-sans-bold text-xl" style={{ writingDirection: 'auto', textAlign: 'left' }}>
        {product.name}
      </Text>
      <Text className="text-[13px] text-muted-foreground">{[productCode(product), product.brand].filter(Boolean).join(' · ')}</Text>
    </View>
  );
  if (!photo.ready) return <View className="flex-row items-center gap-3"><NoPhoto width={64} height={64} className="rounded-2xl" label={product.name} />{title}</View>;
  return (
    <>
      <Pressable accessibilityRole="imagebutton" accessibilityLabel="Zoom photo" onPress={onZoom} className="overflow-hidden rounded-3xl border border-border bg-white">
        <Image source={{ uri: photo.uri }} resizeMode="contain" onError={photo.markFailed} style={{ width, height: width }} accessibilityLabel={`Photo of ${product.name}`} />
      </Pressable>
      {title}
    </>
  );
}
