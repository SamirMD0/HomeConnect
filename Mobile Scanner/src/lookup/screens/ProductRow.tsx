import { memo } from 'react';
import { Image, View } from 'react-native';
import { ChevronDown } from 'lucide-react-native';
import type { ProductRead } from '@shared/lookup-contracts';
import { NoPhoto, ProductImage, useProductPhoto } from '../../components/ui/product-image';
import { Text } from '../../components/ui/text';
import { StatusPill } from '../../kit';
import { Pressable } from '../../ui/Pressable';
import { cn } from '../../lib/utils';
import { productCode } from '../../lib/product-code';
import { useColors } from '../../theme/ThemeProvider';
import { BranchPlaceLines } from '../../stock/PlaceField';
import { branchStockSummary, productBranchQuantities, productExtraStock, shelfPrice, stockPill, type BranchStockSummary } from '../../stock/stock-model';

const RTL_TEXT = { writingDirection: 'auto', textAlign: 'left' } as const;

/** The compact `1B 2J 3W` text: the selected branch is emphasised, the rest are muted. */
function BranchChips({ summary }: { summary: BranchStockSummary }) {
  return (
    <View accessible={false} className="flex-row flex-wrap items-center gap-x-2.5">
      {summary.chips.map((chip) => (
        <Text
          key={chip.branchId}
          className={cn('text-[13px]', chip.selected ? 'font-sans-bold text-primary' : 'font-sans-medium text-muted-foreground')}
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {chip.text}
        </Text>
      ))}
    </View>
  );
}

function ExtraLine({ label, value }: { label: string; value: number }) {
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text numberOfLines={1} className="min-w-0 flex-1 text-[13px] text-muted-foreground">
        {label}
      </Text>
      <Text className="font-sans-semibold text-[13px]" style={{ fontVariant: ['tabular-nums'] }}>
        {value}
      </Text>
    </View>
  );
}

function BranchDropdown({ productId, summary }: { productId: string; summary: BranchStockSummary }) {
  return (
    <View testID="branch-dropdown" className="mx-3 mb-3 ml-[72px] gap-1.5 rounded-xl bg-muted px-3 py-2.5">
      {summary.rows.map((row) => (
        <View key={row.branchId} className="gap-1">
          <View className="flex-row items-center justify-between gap-3">
            <Text numberOfLines={1} className={cn('min-w-0 flex-1 text-[13px]', row.selected && 'font-sans-bold')} style={RTL_TEXT}>
              {row.name}
            </Text>
            <Text className={cn('text-[13px]', row.selected ? 'font-sans-bold' : 'font-sans-semibold')} style={{ fontVariant: ['tabular-nums'] }}>
              {row.counted ? row.quantity : '–'}
            </Text>
          </View>
          {row.closed ? null : <BranchPlaceLines productId={productId} branchId={row.branchId} />}
        </View>
      ))}
      {summary.unassigned > 0 ? <ExtraLine label="Not in a branch" value={summary.unassigned} /> : null}
      {summary.inTransit > 0 ? <ExtraLine label="In transit" value={summary.inTransit} /> : null}
      <View className="flex-row items-center justify-between gap-3 border-t border-border pt-1.5">
        <Text className="font-sans-semibold text-[13px]">Total</Text>
        <Text className="font-sans-bold text-[13px]" style={{ fontVariant: ['tabular-nums'] }}>
          {summary.total}
        </Text>
      </View>
    </View>
  );
}

export type ProductRowProps = {
  item: ProductRead;
  first: boolean;
  last: boolean;
  admin: boolean;
  selectedBranchId?: string | null;
  branchNames: Readonly<Record<string, string>>;
  expanded: boolean;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
};

/** One stock list row. Memoised: only a row whose own props changed redraws while typing or scrolling. */
export const ProductRow = memo(function ProductRow({ item, first, last, admin, selectedBranchId, branchNames, expanded, onOpen, onToggle }: ProductRowProps) {
  const colors = useColors();
  const pill = stockPill(item);
  const price = shelfPrice(item);
  const code = productCode(item);
  const summary = item.trackStock ? branchStockSummary(productBranchQuantities(item), selectedBranchId, branchNames, productExtraStock(item, admin)) : null;
  // Every tracked product with branch rows gets the dropdown, zeros included; the chips list only branches with stock.
  const hasChips = Boolean(summary?.chips.length);
  // "N in stock" gives way to the branch quantities; Low, Out, Not tracked and Not counted stay.
  const showPill = !hasChips || pill.tone !== 'success';
  const noCost = admin && item.costMissing;
  return (
    <View
      className={cn('border-x border-border bg-card', first ? 'rounded-t-2xl border-t' : 'border-t', last && 'rounded-b-2xl border-b')}
    >
      <Pressable
        testID={`product-${item.id}`}
        accessibilityRole="button"
        accessibilityLabel={[code, item.name, item.brand, price, hasChips && summary ? summary.spoken : pill.label].filter(Boolean).join(', ')}
        onPress={() => onOpen(item.id)}
        className={cn('flex-row items-start gap-3 px-3 pt-2.5 active:bg-muted', summary ? 'pb-0.5' : 'min-h-[72px] pb-1.5')}
      >
        <ProductImage product={item} size={48} />
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-baseline gap-2">
            <Text numberOfLines={1} className="shrink font-sans-bold text-[15px]" style={RTL_TEXT}>
              {code}
            </Text>
            {item.brand ? (
              <Text numberOfLines={1} className="min-w-0 shrink-[2] text-[13px] text-muted-foreground" style={RTL_TEXT}>
                {item.brand}
              </Text>
            ) : null}
          </View>
          <Text numberOfLines={2} className="text-[13px] text-muted-foreground" style={RTL_TEXT}>
            {item.name}
          </Text>
          {!summary ? <StatusPill className="mt-1" label={pill.label} tone={pill.tone} /> : null}
        </View>
        <View className="shrink-0 items-end gap-1">
          <Text className="font-sans-bold text-[15px]" style={{ fontVariant: ['tabular-nums'] }}>
            {price ?? '—'}
          </Text>
          {noCost ? <Text className="text-[11px] text-red-700">No cost</Text> : null}
        </View>
      </Pressable>
      {summary ? (
        <Pressable
          testID={`product-branches-${item.id}`}
          accessibilityRole="button"
          accessibilityLabel={`Stock by branch${hasChips ? `: ${summary.spoken}` : ': none in stock'}. ${expanded ? 'Hide' : 'Show'} all branches`}
          accessibilityState={{ expanded }}
          onPress={() => onToggle(item.id)}
          className="ml-[72px] min-h-11 flex-row items-center gap-2 pr-3 active:opacity-70"
        >
          {hasChips ? <BranchChips summary={summary} /> : null}
          {showPill ? <StatusPill className="self-center" label={pill.label} tone={pill.tone} /> : null}
          <View className="ml-auto h-7 w-7 items-center justify-center rounded-full bg-muted" style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }}>
            <ChevronDown size={16} color={colors['muted-foreground']} />
          </View>
        </Pressable>
      ) : null}
      {summary && expanded ? <BranchDropdown productId={item.id} summary={summary} /> : null}
    </View>
  );
});

/** Grid card media: a square photo when one loads; otherwise a short strip with a small icon. */
function CardMedia({ product, width }: { product: ProductRead; width: number }) {
  const photo = useProductPhoto(product);
  if (!photo.ready) return <NoPhoto width={width} height={Math.round(width / 2)} className="rounded-none border-0" label={product.name} />;
  return (
    <View style={{ width, height: width }} className="items-center justify-center bg-white">
      <Image source={{ uri: photo.uri }} resizeMode="contain" onError={photo.markFailed} style={{ width, height: width }} accessibilityLabel={`Photo of ${product.name}`} />
    </View>
  );
}

export type ProductCardProps = Pick<ProductRowProps, 'item' | 'admin' | 'selectedBranchId' | 'branchNames' | 'onOpen'> & { width: number };

export const ProductCard = memo(function ProductCard({ item, admin, selectedBranchId, branchNames, onOpen, width }: ProductCardProps) {
  const pill = stockPill(item);
  const price = shelfPrice(item);
  const code = productCode(item);
  const summary = item.trackStock ? branchStockSummary(productBranchQuantities(item), selectedBranchId, branchNames, productExtraStock(item, admin)) : null;
  const chips = summary && summary.chips.length ? summary : null;
  return (
    <Pressable
      testID={`product-card-${item.id}`}
      accessibilityRole="button"
      accessibilityLabel={[code, item.name, item.brand, price, chips ? chips.spoken : pill.label].filter(Boolean).join(', ')}
      onPress={() => onOpen(item.id)}
      style={{ width }}
      className="overflow-hidden rounded-2xl border border-border bg-card active:opacity-90"
    >
      <CardMedia product={item} width={width} />
      <View className="gap-1 p-3">
        <Text numberOfLines={1} className="font-sans-bold text-[15px]" style={RTL_TEXT}>
          {code}
        </Text>
        {item.brand ? (
          <Text numberOfLines={1} className="text-[13px] text-muted-foreground" style={RTL_TEXT}>
            {item.brand}
          </Text>
        ) : null}
        <Text numberOfLines={2} className="min-h-9 text-[13px] text-muted-foreground" style={RTL_TEXT}>
          {item.name}
        </Text>
        <View className="flex-row items-center justify-between gap-2">
          <Text numberOfLines={1} className="shrink font-sans-bold text-[15px]" style={{ fontVariant: ['tabular-nums'] }}>
            {price ?? '—'}
          </Text>
          {admin && item.costMissing ? <Text className="text-[11px] text-red-700">No cost</Text> : null}
        </View>
        {chips ? <BranchChips summary={chips} /> : null}
        {!chips || pill.tone !== 'success' ? <StatusPill label={pill.label} tone={pill.tone} /> : null}
      </View>
    </Pressable>
  );
});
