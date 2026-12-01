import { useEffect, useMemo, useState } from 'react';
import { Alert, AppState, Image, ScrollView, View, useWindowDimensions } from 'react-native';
import { FileText, RotateCw, Trash2 } from 'lucide-react-native';
import { clientFrom } from '../api/products-api';
import {
  listSupplierPurchases,
  listSuppliers,
  SupplierPurchaseSummary,
  SupplierSummary,
} from '../api/suppliers-api';
import { selectedBranchHeaders } from '../branches/branch-selection';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { QueuedReceipt, receiptQueue, uploadFailureMessage } from '../services/receipt-queue';
import { ConnectionSettings } from '../types/scanner.types';
import { ActionRow, EntityRow, InlineError, PrimaryButton, StatusPill, displayDate, type RowAction } from '../kit';
import type { KitTone } from '../kit/tone';
import { BillViewer } from '../suppliers/BillViewer';

type Status = QueuedReceipt['status'];
/** Groups in the order they need attention. */
const groups: { status: Status; label: string; pill: string; tone: KitTone }[] = [
  { status: 'failed', label: 'Failed', pill: 'Failed', tone: 'danger' },
  { status: 'blocked', label: 'Needs a purchase', pill: 'Blocked', tone: 'warning' },
  { status: 'uploading', label: 'Sending', pill: 'Sending', tone: 'brand' },
  { status: 'pending', label: 'Waiting', pill: 'Waiting', tone: 'neutral' },
];
const statusOf = (status: Status) => groups.find((group) => group.status === status) ?? groups[3]!;

/**
 * Unsent bill photos saved on this phone: a thumbnail grid grouped by status.
 * Tap opens the photo full screen with Retry, Change purchase (blocked) and
 * Delete docked under it. The queue logic is unchanged.
 */
export function PendingBillsScreen({
  connection,
  token,
  onDone,
}: {
  connection: ConnectionSettings;
  token: string;
  onDone: () => void;
}) {
  const client = useMemo(() => clientFrom(connection, token), [connection, token]);
  const { width } = useWindowDimensions();
  const [items, setItems] = useState<QueuedReceipt[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [changing, setChanging] = useState<QueuedReceipt | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierSummary[]>([]);
  const [purchases, setPurchases] = useState<SupplierPurchaseSummary[]>([]);
  const queue = receiptQueue();
  const refresh = async () => setItems(await queue.listPending());
  useEffect(() => {
    const load = () => {
      void queue
        .listPending()
        .then(setItems)
        .catch((error: Error) => setMessage(error.message));
    };
    load();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') load();
    });
    const timer = setInterval(load, 2000);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [queue]);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await action();
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update pending bills.');
    } finally {
      setBusy(false);
    }
  };
  const change = async (id: string | null, label: string) => {
    if (!changing) return;
    await queue.changePurchase(changing.id, id, label, changing.supplierId);
    setChanging(null);
  };

  const open = items.find((item) => item.id === openId) ?? null;
  const otherScope = (item: QueuedReceipt) =>
    Boolean(
      (item.branchId && item.branchId !== selectedBranchHeaders()['X-Branch-Scope']) ||
        (item.serverUrl && item.serverUrl !== client.baseUrl)
    );
  const actions = (item: QueuedReceipt): RowAction[] => [
    {
      label: 'Retry',
      icon: RotateCw,
      disabled: busy || item.status === 'uploading' || otherScope(item),
      onPress: () =>
        void run(async () => {
          await queue.retry(item.id);
          await queue.flush(client, undefined, item.id);
          const remaining = (await queue.listPending()).find((row) => row.id === item.id);
          setMessage(remaining ? uploadFailureMessage(remaining) : 'Bill uploaded.');
          if (!remaining) setOpenId(null);
        }),
    },
    ...(item.status === 'blocked'
      ? [
          {
            label: 'Purchase',
            icon: FileText,
            tone: 'neutral' as const,
            disabled: busy || otherScope(item),
            onPress: () =>
              void run(async () => {
                if (item.supplierId) setPurchases(await listSupplierPurchases(client, item.supplierId));
                else {
                  setSuppliers(await listSuppliers(client));
                  setPurchases([]);
                }
                setChanging(item);
              }),
          },
        ]
      : []),
    {
      label: 'Delete',
      icon: Trash2,
      tone: 'danger' as const,
      disabled: busy || item.status === 'uploading',
      onPress: () =>
        Alert.alert('Delete pending bill?', 'This removes the photo saved on this phone.', [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () =>
              void run(async () => {
                await queue.remove(item.id);
                setOpenId(null);
              }),
          },
        ]),
    },
  ];

  const columns = width >= 600 ? 4 : 3;
  const tile = Math.floor((Math.min(width, 760) - 32 - 8 * (columns - 1)) / columns);

  return (
    <View className="flex-1 bg-background">
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-4 px-4 pb-10 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
      >
        <View className="gap-1">
          <Text accessibilityRole="header" className="font-sans-bold text-2xl">
            Unsent bill photos
          </Text>
          <Text className="text-sm text-muted-foreground">They send when the PC is reachable</Text>
        </View>
        {message && !open ? <InlineError message={message} /> : null}
        {!items.length ? (
          <View className="items-center gap-1 py-12">
            <Text className="font-sans-bold text-base">Nothing waiting</Text>
            <Text className="text-center text-sm text-muted-foreground">Every bill photo has been sent</Text>
          </View>
        ) : (
          groups.map((group) => {
            const rows = items.filter((item) => item.status === group.status);
            if (!rows.length) return null;
            return (
              <View key={group.status} className="gap-2">
                <View className="flex-row items-center gap-2">
                  <Text className="font-sans-semibold text-sm text-muted-foreground">{group.label}</Text>
                  <StatusPill label={String(rows.length)} tone={group.tone} />
                </View>
                <View className="flex-row flex-wrap gap-2">
                  {rows.map((item) => (
                    <PendingTile key={item.id} item={item} width={tile} onPress={() => setOpenId(item.id)} />
                  ))}
                </View>
              </View>
            );
          })
        )}
        <View className="flex-row">
          <PrimaryButton label="Done" variant="outline" disabled={busy} onPress={onDone} />
        </View>
      </ScrollView>

      <BillViewer
        visible={Boolean(open)}
        title={open?.supplierPurchaseLabel ?? 'Bill'}
        meta={open ? [displayDate(open.capturedAt), open.note].filter(Boolean).join(' · ') : undefined}
        status={open ? statusOf(open.status) : undefined}
        uri={open?.localPath}
        onClose={() => {
          setOpenId(null);
          setChanging(null);
        }}
        error={open ? (message ?? open.lastError) : null}
      >
        {open && changing ? (
          <ChangePurchase
            item={changing}
            busy={busy}
            suppliers={suppliers}
            purchases={purchases}
            onSupplier={(supplier) =>
              void run(async () => {
                setPurchases(await listSupplierPurchases(client, supplier.id));
                setChanging({ ...changing, supplierId: supplier.id, supplierPurchaseLabel: supplier.name });
              })
            }
            onPick={(id, label) => void run(() => change(id, label))}
            onCancel={() => setChanging(null)}
          />
        ) : open ? (
          <View className="gap-2">
            {otherScope(open) ? (
              <Text className="text-xs text-muted-foreground">Switch to the bill&apos;s PC and branch to retry</Text>
            ) : null}
            <ActionRow actions={actions(open)} />
          </View>
        ) : null}
      </BillViewer>
    </View>
  );
}

function PendingTile({ item, width, onPress }: { item: QueuedReceipt; width: number; onPress: () => void }) {
  const status = statusOf(item.status);
  return (
    <Pressable
      testID={`pending-${item.id}`}
      accessibilityRole="button"
      accessibilityLabel={`Bill for ${item.supplierPurchaseLabel}, ${status.label}`}
      onPress={onPress}
      className="overflow-hidden rounded-2xl border border-border bg-card active:opacity-80"
      style={{ width }}
    >
      <Image source={{ uri: item.localPath }} style={{ width, height: width * 1.15 }} resizeMode="cover" accessibilityIgnoresInvertColors />
      <View className="gap-1 px-2 py-1.5">
        <Text numberOfLines={1} className="text-xs" style={{ writingDirection: 'auto', textAlign: 'left' }}>
          {item.supplierPurchaseLabel.split(' · ')[0]}
        </Text>
        <StatusPill label={status.pill} tone={status.tone} className="self-start" />
      </View>
    </Pressable>
  );
}

/** Pick the purchase (or first the supplier, for older bills) for a blocked bill. */
function ChangePurchase({
  item,
  busy,
  suppliers,
  purchases,
  onSupplier,
  onPick,
  onCancel,
}: {
  item: QueuedReceipt;
  busy: boolean;
  suppliers: SupplierSummary[];
  purchases: SupplierPurchaseSummary[];
  onSupplier: (supplier: SupplierSummary) => void;
  onPick: (id: string | null, label: string) => void;
  onCancel: () => void;
}) {
  const name = item.supplierPurchaseLabel.split(' · ')[0];
  const linkable = purchases.filter((row) => row.supplierReceivingId);
  return (
    <View className="gap-2" style={{ maxHeight: 380 }}>
      <Text className="font-sans-bold text-base">{item.supplierId ? 'Change purchase' : 'Choose the supplier'}</Text>
      <ScrollView className="rounded-2xl border border-border">
        {!item.supplierId
          ? suppliers.map((supplier, index) => (
              <View key={supplier.id} className={index ? 'border-t border-border' : undefined}>
                <EntityRow name={supplier.name} meta={supplier.phone ?? 'Supplier'} onPress={busy ? undefined : () => onSupplier(supplier)} />
              </View>
            ))
          : [
              <EntityRow key="none" icon={FileText} name="No purchase yet" meta="Send the photo on its own" onPress={busy ? undefined : () => onPick(null, `${name} · No purchase yet`)} />,
              ...linkable.map((row) => {
                const ref = `Ref # ${row.referenceNumber ?? row.id.slice(0, 8)}`;
                return (
                  <View key={row.id} className="border-t border-border">
                    <EntityRow icon={FileText} name={ref} meta={displayDate(row.receivedOn)} onPress={busy ? undefined : () => onPick(row.supplierReceivingId!, `${name} · ${ref}`)} />
                  </View>
                );
              }),
            ]}
      </ScrollView>
      <View className="flex-row">
        <PrimaryButton label="Cancel" variant="outline" onPress={onCancel} />
      </View>
    </View>
  );
}
