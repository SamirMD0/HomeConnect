import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Image, View, useWindowDimensions } from 'react-native';
import { FileImage, ShoppingCart } from 'lucide-react-native';
import type { BillRead, PurchaseRead, StatementRead } from '@shared/lookup-contracts';
import { formatMoney } from '@shared/money-format';
import { getBillImage, listBills, listPurchases } from '../api/supplier-lookup-api';
import { useLookup, useLookupPages } from '../lookup/useLookup';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import {
  BottomSheet,
  ChoiceChip,
  EntityRow,
  EntityRowSkeleton,
  InfoRows,
  InlineError,
  PrimaryButton,
  RowGroup,
  StatusPill,
  Timeline,
  displayDate,
} from '../kit';
import { statementActivity } from '../customers/customer-model';
import { billStatus, purchaseRow, purchaseStatus } from './supplier-model';

/* ---------- Purchases ---------- */

/** Purchases tab: date, receipt and total per row; tap for the details sheet. */
export function SupplierPurchases({ supplierId }: { supplierId: string }) {
  const { client, key } = useLookup();
  const [open, setOpen] = useState<PurchaseRead | null>(null);
  const purchases = useLookupPages(key('supplier-purchases', { id: supplierId }), (page) => listPurchases(client, supplierId, page));
  const items = purchases.data?.pages.flatMap((page) => page.items) ?? [];
  if (purchases.isPending)
    return (
      <RowGroup>
        <EntityRowSkeleton count={4} />
      </RowGroup>
    );
  if (purchases.isError)
    return <InlineError message={purchases.error?.message ?? 'Purchases not loaded'} onRetry={() => void purchases.refetch()} />;
  if (!items.length) return <Text className="py-8 text-center text-sm text-muted-foreground">No purchases yet</Text>;
  return (
    <View className="gap-3">
      <RowGroup>
        {items.map((purchase) => {
          const row = purchaseRow(purchase);
          return (
            <EntityRow
              key={purchase.id}
              testID={`purchase-${purchase.id}`}
              icon={ShoppingCart}
              name={row.title}
              meta={row.meta}
              amount={row.amount}
              amountTone={row.muted ? 'neutral' : undefined}
              onPress={() => setOpen(purchase)}
            />
          );
        })}
      </RowGroup>
      {purchases.hasNextPage ? (
        <PrimaryButton
          label="Show more"
          variant="outline"
          loading={purchases.isFetchingNextPage}
          onPress={() => void purchases.fetchNextPage()}
        />
      ) : null}
      <BottomSheet visible={Boolean(open)} onClose={() => setOpen(null)} title={open ? purchaseRow(open).title : 'Purchase'}>
        {open ? (
          <InfoRows
            rows={[
              ['Date', displayDate(open.transactionDate)],
              ['Total', formatMoney(open.amount, open.currency ?? 'USD')],
              ['Due', open.dueDate ? displayDate(open.dueDate) : null],
              ['Status', purchaseStatus(open.status)],
              ['Stock', open.supplierReceivingId ? 'Received' : 'No stock received'],
              ['Note', open.description || null],
            ]}
          />
        ) : null}
      </BottomSheet>
    </View>
  );
}

/* ---------- Bills ---------- */

type Linked = 'all' | 'true' | 'false';
const linkedChips: { value: Linked; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'false', label: 'Not matched' },
  { value: 'true', label: 'Matched' },
];

/** Bills tab: photo thumbnails with a status badge; tap for the full photo. */
export function SupplierBills({ supplierId }: { supplierId: string }) {
  const { client, key } = useLookup();
  const { width } = useWindowDimensions();
  const [linked, setLinked] = useState<Linked>('all'),
    [open, setOpen] = useState<BillRead | null>(null);
  const bills = useQuery({
    queryKey: key('supplier-bills', { id: supplierId, linked }),
    queryFn: () => listBills(client, supplierId, linked),
  });
  const columns = width >= 600 ? 4 : 3;
  // The tab's content width (page padding 16 each side, 8 between tiles), capped like the page.
  const tile = Math.floor((Math.min(width, 760) - 32 - 8 * (columns - 1)) / columns);
  return (
    <View className="gap-3">
      <View className="flex-row gap-2">
        {linkedChips.map((chip) => (
          <ChoiceChip key={chip.value} label={chip.label} selected={linked === chip.value} onPress={() => setLinked(chip.value)} />
        ))}
      </View>
      {bills.isPending ? (
        <View className="flex-row flex-wrap gap-2">
          {[0, 1, 2].map((index) => (
            <View key={index} className="rounded-2xl bg-muted" style={{ width: tile, height: tile * 1.3 }} />
          ))}
        </View>
      ) : bills.isError ? (
        <InlineError message={bills.error?.message ?? 'Bills not loaded'} onRetry={() => void bills.refetch()} />
      ) : !bills.data?.length ? (
        <Text className="py-8 text-center text-sm text-muted-foreground">No bills</Text>
      ) : (
        <View className="flex-row flex-wrap gap-2">
          {bills.data.map((bill) => (
            <BillTile key={bill.id} bill={bill} width={tile} onPress={() => setOpen(bill)} />
          ))}
        </View>
      )}
      <BillPreviewSheet bill={open} onClose={() => setOpen(null)} />
    </View>
  );
}

/** One bill: the photo (shop Wi-Fi only), page count and a status badge. */
export function BillTile({ bill, width, onPress }: { bill: BillRead; width: number; onPress: () => void }) {
  const { client, key, session } = useLookup();
  const colors = useColors();
  const cloud = session.mode === 'cloud';
  const image = useQuery({
    queryKey: key('bill-image', { id: bill.id }),
    queryFn: () => getBillImage(client, bill),
    enabled: !cloud,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const status = billStatus(bill);
  const pages = bill.pageCount ?? bill.pages?.length ?? 1;
  return (
    <Pressable
      testID={`bill-${bill.id}`}
      accessibilityRole="button"
      accessibilityLabel={`Bill ${displayDate(bill.capturedAt)}, ${status.label}`}
      onPress={onPress}
      className="overflow-hidden rounded-2xl border border-border bg-card active:opacity-80"
      style={{ width }}
    >
      <View className="items-center justify-center bg-muted" style={{ width, height: width * 1.15 }}>
        {image.data ? (
          <Image source={{ uri: image.data }} style={{ width, height: width * 1.15 }} resizeMode="cover" accessibilityIgnoresInvertColors />
        ) : (
          <FileImage size={26} color={colors['slate-400']} />
        )}
        {pages > 1 ? (
          <View className="absolute right-1.5 top-1.5 rounded-full bg-black/60 px-1.5 py-0.5">
            <Text className="text-[11px] font-sans-semibold text-white">{`${pages} pages`}</Text>
          </View>
        ) : null}
      </View>
      <View className="gap-1 px-2 py-1.5">
        <Text numberOfLines={1} className="text-xs text-muted-foreground">
          {displayDate(bill.capturedAt)}
        </Text>
        <StatusPill label={status.label} tone={status.tone} className="self-start" />
      </View>
    </Pressable>
  );
}

/** Full photo of a bill; on the cloud the photo stays on the shop PC. */
export function BillPreviewSheet({ bill, onClose }: { bill: BillRead | null; onClose: () => void }) {
  const { client, key, session } = useLookup();
  const cloud = session.mode === 'cloud';
  const image = useQuery({
    queryKey: key('bill-image', { id: bill?.id }),
    queryFn: () => getBillImage(client, bill!),
    enabled: Boolean(bill) && !cloud,
    staleTime: 10 * 60_000,
  });
  const status = bill ? billStatus(bill) : undefined;
  return (
    <BottomSheet visible={Boolean(bill)} onClose={onClose} title="Bill photo">
      <View className="gap-3">
        {status ? (
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-muted-foreground">{bill ? displayDate(bill.capturedAt) : ''}</Text>
            <StatusPill label={status.label} tone={status.tone} />
          </View>
        ) : null}
        {cloud ? (
          <Text className="text-sm text-muted-foreground">Photo available on the shop Wi-Fi</Text>
        ) : image.isError ? (
          <InlineError message={image.error?.message ?? 'Photo not loaded'} onRetry={() => void image.refetch()} />
        ) : image.data ? (
          <Image accessibilityLabel="Supplier bill photo" source={{ uri: image.data }} style={{ width: '100%', height: 480 }} resizeMode="contain" />
        ) : (
          <View className="h-60 rounded-2xl bg-muted" />
        )}
        {bill?.note ? <Text className="text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>{bill.note}</Text> : null}
      </View>
    </BottomSheet>
  );
}

/* ---------- Statement ---------- */

/** Statement tab: the PC's statement as a month-grouped timeline with its running balance. */
export function SupplierStatementTab({
  statement,
  range,
  onRetry,
  onFull,
}: {
  statement: { data?: StatementRead; isError: boolean; error: Error | null };
  range: { from: string; to: string };
  onRetry: () => void;
  onFull: () => void;
}) {
  const data = statement.data;
  if (statement.isError) return <InlineError message={statement.error?.message ?? 'Statement not loaded'} onRetry={onRetry} />;
  if (!data)
    return (
      <RowGroup>
        <EntityRowSkeleton count={4} />
      </RowGroup>
    );
  return (
    <View className="gap-3">
      <Timeline
        entries={statementActivity(data, 'supplier')}
        opening={{ label: `Opening ${displayDate(range.from)}`, value: formatMoney(data.openingBalance) }}
        closing={{ label: 'Now', value: formatMoney(data.closingBalance) }}
        empty="No movements in 6 months"
      />
      <PrimaryButton label="Full statement" variant="outline" onPress={onFull} />
    </View>
  );
}
