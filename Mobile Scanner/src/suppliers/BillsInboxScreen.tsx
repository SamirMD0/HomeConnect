import { useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useRouter } from 'expo-router';
import { Alert, RefreshControl, ScrollView, View, useWindowDimensions } from 'react-native';
import { Camera, FileText, Link2, Trash2 } from 'lucide-react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatMoney } from '@shared/money-format';
import type { Currency } from '@shared/lookup-contracts';
import { listPurchases } from '../api/supplier-lookup-api';
import { replaceBillPage, uploadReceipt } from '../api/receipts-api';
import { useLookup } from '../lookup/useLookup';
import { queryKeys } from '../query/keys';
import { prepareReceiptPhoto } from '../services/receipt-photo';
import { Text } from '../components/ui/text';
import { ActionRow, EntityRow, EntityRowSkeleton, InlineError, PrimaryButton, RowGroup, displayDate, type RowAction } from '../kit';
import { BillTile } from './SupplierTabs';
import { BillViewer } from './BillViewer';
import { billStatus } from './supplier-model';
import { enqueueCloudAction } from '../offline/outbox-runtime';
import {
  billPages,
  canDeleteBill,
  deleteBill,
  linkBillToEntry,
  linkBillToPurchase,
  listRecentPayments,
  listUnlinkedBills,
  type InboxBill,
} from './bills-inbox';
import { useFeature } from '../navigation/useFeature';

type Mode = 'menu' | 'purchase' | 'payment';
type Message = { tone: 'success' | 'danger'; text: string };

/** One new photo from the camera, prepared like every other bill page. */
async function takePhoto(): Promise<string | null> {
  const access = await ImagePicker.requestCameraPermissionsAsync();
  if (!access.granted) throw new Error('Allow camera access to photograph the bill.');
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled || !result.assets[0]) return null;
  return prepareReceiptPhoto(result.assets[0]);
}

/**
 * Bills inbox: bill photos not yet linked. Link each to a purchase or a
 * payment, create the purchase from it, add or replace pages, or delete it.
 */
export function BillsInboxScreen() {
  const { client, key, scope, session } = useLookup(),
    router = useRouter(),
    available = useFeature();
  const queryClient = useQueryClient();
  const { width } = useWindowDimensions();
  const [selected, setSelected] = useState<InboxBill | null>(null),
    [mode, setMode] = useState<Mode>('menu'),
    [pageIndex, setPageIndex] = useState(0),
    [saving, setSaving] = useState(''),
    [message, setMessage] = useState<Message | null>(null),
    [sheetError, setSheetError] = useState<string | null>(null);

  const bills = useQuery({ queryKey: key('bills-inbox'), queryFn: () => listUnlinkedBills(client) });
  const purchases = useQuery({
    queryKey: key('bill-link-purchases', { supplierId: selected?.supplierId }),
    queryFn: async () => (await listPurchases(client, selected!.supplierId, 1)).items,
    enabled: Boolean(selected && mode === 'purchase'),
  });
  const payments = useQuery({
    queryKey: key('bill-link-payments', { supplierId: selected?.supplierId }),
    queryFn: () => listRecentPayments(client, selected!.supplierId),
    enabled: Boolean(selected && mode === 'payment'),
  });

  const pages = selected ? billPages(selected) : [];
  const page = pages[Math.min(pageIndex, Math.max(pages.length - 1, 0))];

  const close = () => {
    setSelected(null);
    setMode('menu');
    setPageIndex(0);
    setSheetError(null);
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.scope(scope) });
  const cloud = session.mode === 'cloud';
  /** Over the cloud every bill action is queued for the shop PC, in the bill's branch. */
  const queue = async (
    bill: InboxBill,
    type: 'supplier_bill.link' | 'supplier_bill.delete' | 'supplier_bill.replace' | 'supplier_bill.upload',
    payload: Record<string, unknown>,
    summary: string,
    photo?: string
  ) =>
    enqueueCloudAction({
      type,
      branchId: bill.branchId,
      submissionKey: (await import('expo-crypto')).randomUUID(),
      payload,
      summary: `${summary} · ${bill.supplierName}`,
      ...(photo ? { photo: { uri: photo, mime: 'image/jpeg' } } : {}),
    });
  const sent = 'Sent to the shop PC. Open Waiting for the result.';

  /** Run one sheet action; on success close the sheet and show `done`. */
  const act = async (id: string, work: () => Promise<unknown>, done: string) => {
    if (saving) return;
    setSaving(id);
    setSheetError(null);
    try {
      await work();
      setMessage({ tone: 'success', text: done });
      close();
      await refresh();
    } catch (error) {
      setSheetError(error instanceof Error ? error.message : 'That did not work. Try again.');
    } finally {
      setSaving('');
    }
  };

  const addPage = (bill: InboxBill) =>
    act(
      'add-page',
      async () => {
        const uri = await takePhoto();
        if (!uri) throw new Error('No photo taken.');
        if (cloud) {
          await queue(bill, 'supplier_bill.upload',
            { supplierId: bill.supplierId, billGroupId: bill.billGroupId ?? bill.id }, 'Bill page', uri);
          return;
        }
        await uploadReceipt(client, {
          supplierPurchaseId: null,
          supplierId: bill.supplierId,
          localUri: uri,
          mime: 'image/jpeg',
          billGroupId: bill.billGroupId ?? bill.id,
        });
      },
      cloud ? sent : 'Page added to the bill.'
    );

  const replacePage = () =>
    page &&
    act(
      'replace',
      async () => {
        const uri = await takePhoto();
        if (!uri) throw new Error('No photo taken.');
        if (cloud && selected) {
          await queue(selected, 'supplier_bill.replace', { billId: page.id }, 'Retaken bill page', uri);
          return;
        }
        await replaceBillPage(client, page, uri);
      },
      cloud ? sent : 'Page replaced. The old photo is kept on the PC.'
    );

  const remove = (whole: boolean) => () =>
    cloud && selected
      ? queue(selected, 'supplier_bill.delete', { billId: page!.id, wholeBill: whole }, whole ? 'Delete bill' : 'Delete bill page')
      : deleteBill(client, page!, whole);
  const confirmDelete = () => {
    if (!selected || !page) return;
    const many = pages.length > 1;
    Alert.alert(
      many ? 'Delete which?' : 'Delete this bill?',
      'The PC keeps a record of who deleted it.',
      [
        { text: 'Cancel', style: 'cancel' },
        ...(many
          ? [
              {
                text: `Page ${pageIndex + 1} only`,
                onPress: () => void act('delete', remove(false), cloud ? sent : 'Page deleted.'),
              },
            ]
          : []),
        {
          text: many ? 'Whole bill' : 'Delete',
          style: 'destructive' as const,
          onPress: () => void act('delete', remove(true), cloud ? sent : 'Bill deleted.'),
        },
      ]
    );
  };

  /** One bill, four actions: purchase, link, page, delete (decided 2026-11-23). */
  const billActions = (bill: InboxBill): RowAction[] => [
    ...(session.can('supplierInvoices.write') && available('supplierInvoice')
      ? [{
          label: 'Purchase',
          icon: FileText,
          onPress: () => {
            close();
            router.push({
              pathname: '/(tabs)/suppliers/invoice',
              params: { billId: bill.id, billBranchId: bill.branchId, supplierId: bill.supplierId },
            });
          },
        }]
      : []),
    {
      label: 'Link',
      icon: Link2,
      tone: 'neutral' as const,
      onPress: () =>
        Alert.alert('Link this bill to', undefined, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'A payment', onPress: () => setMode('payment') },
          { text: 'A purchase', onPress: () => setMode('purchase') },
        ]),
    },
    {
      label: 'Page',
      icon: Camera,
      tone: 'neutral' as const,
      onPress: () =>
        Alert.alert('Bill pages', 'Photograph a new page, or retake the page shown.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Retake this page', onPress: () => void replacePage() },
          { text: 'Add a page', onPress: () => void addPage(bill) },
        ]),
    },
    ...(canDeleteBill(bill, session.user)
      ? [{ label: 'Delete', icon: Trash2, tone: 'danger' as const, onPress: confirmDelete }]
      : []),
  ];

  // The inbox only holds unmatched bills, so the grid is grouped by supplier.
  const groups = groupBySupplier(bills.data ?? []);
  const columns = width >= 600 ? 4 : 3;
  const tile = Math.floor((Math.min(width, 760) - 32 - 8 * (columns - 1)) / columns);

  return (
    <>
      <Stack.Screen options={{ title: 'Bills inbox' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-10 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={bills.isRefetching} onRefresh={() => void bills.refetch()} />}
      >
        {message ? (
          message.tone === 'success' ? (
            <View className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3">
              <Text className="text-sm text-emerald-700">{message.text}</Text>
            </View>
          ) : (
            <InlineError message={message.text} />
          )
        ) : null}
        {bills.isPending ? (
          <View className="flex-row flex-wrap gap-2">
            {[0, 1, 2].map((index) => (
              <View key={index} className="rounded-2xl bg-muted" style={{ width: tile, height: tile * 1.5 }} />
            ))}
          </View>
        ) : bills.isError ? (
          <InlineError message={bills.error?.message ?? 'Bills not loaded'} onRetry={() => void bills.refetch()} />
        ) : !groups.length ? (
          <View className="items-center gap-1 py-12">
            <Text className="font-sans-bold text-base">All bills are matched</Text>
            <Text className="text-center text-sm text-muted-foreground">New unmatched bills appear here</Text>
          </View>
        ) : (
          groups.map((group) => (
            <View key={group.supplierId} className="gap-2">
              <Text numberOfLines={1} className="font-sans-semibold text-sm text-muted-foreground" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                {`${group.name} · ${group.bills.length}`}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {group.bills.map((bill) => (
                  <BillTile
                    key={bill.id}
                    bill={bill}
                    width={tile}
                    onPress={() => {
                      setMessage(null);
                      setSelected(bill);
                    }}
                  />
                ))}
              </View>
            </View>
          ))
        )}
      </ScrollView>

      <BillViewer
        visible={Boolean(selected)}
        title={selected?.supplierName ?? 'Bill'}
        meta={selected ? [displayDate(selected.capturedAt), selected.note].filter(Boolean).join(' · ') : undefined}
        status={selected ? billStatus(selected) : undefined}
        page={page}
        pageIndex={pageIndex}
        pageCount={pages.length}
        onPage={setPageIndex}
        onClose={close}
        error={sheetError}
      >
        {selected && mode === 'menu' ? (
          <View className="gap-2">
            <ActionRow actions={billActions(selected).map((action) => ({ ...action, disabled: Boolean(saving) }))} />
            {saving ? <Text className="text-center text-xs text-muted-foreground">Working…</Text> : null}
          </View>
        ) : selected && mode === 'purchase' ? (
          <PickList
            title="Link to a purchase"
            loading={purchases.isPending}
            error={purchases.isError ? (purchases.error?.message ?? 'Purchases not loaded') : undefined}
            empty="No purchases yet"
            onBack={() => setMode('menu')}
            rows={(purchases.data ?? [])
              .filter((purchase) => purchase.status !== 'REMOVED')
              .map((purchase) => ({
                id: purchase.id,
                title: purchase.receiptNumber ? `Invoice ${purchase.receiptNumber}` : purchase.description,
                meta: `${displayDate(purchase.transactionDate)}${saving === purchase.id ? ' · Linking…' : ''}`,
                amount: formatMoney(purchase.amount, purchase.currency),
                onPress: saving
                  ? undefined
                  : () =>
                      void act(
                        purchase.id,
                        () => cloud
                          ? queue(selected, 'supplier_bill.link', { billId: selected.id, transactionId: purchase.id }, 'Link bill to purchase')
                          : linkBillToPurchase(client, selected, purchase),
                        cloud ? sent : `Bill from ${selected.supplierName} linked to the purchase.`
                      ),
              }))}
          />
        ) : selected ? (
          <PickList
            title="Link to a payment"
            loading={payments.isPending}
            error={payments.isError ? (payments.error?.message ?? 'Payments not loaded') : undefined}
            empty="No payments yet"
            onBack={() => setMode('menu')}
            rows={(payments.data ?? []).map((payment) => ({
              id: payment.id,
              title: formatMoney(payment.amount, payment.currency as Currency | undefined),
              meta: `${displayDate(payment.transactionDate)} · ${payment.description}${saving === payment.id ? ' · Linking…' : ''}`,
              onPress: saving
                ? undefined
                : () =>
                    void act(
                      payment.id,
                      () => cloud
                        ? queue(selected, 'supplier_bill.link', { billId: selected.id, transactionId: payment.id }, 'Link bill to payment')
                        : linkBillToEntry(client, selected, payment.id),
                      cloud ? sent : `Bill from ${selected.supplierName} linked to the payment.`
                    ),
            }))}
          />
        ) : null}
      </BillViewer>
    </>
  );
}

function groupBySupplier(bills: InboxBill[]) {
  const groups: { supplierId: string; name: string; bills: InboxBill[] }[] = [];
  for (const bill of bills) {
    const group = groups.find((item) => item.supplierId === bill.supplierId);
    if (group) group.bills.push(bill);
    else groups.push({ supplierId: bill.supplierId, name: bill.supplierName, bills: [bill] });
  }
  return groups;
}

/** A short pick list docked under the bill photo (link to a purchase or payment). */
function PickList({
  title,
  rows,
  loading,
  error,
  empty,
  onBack,
}: {
  title: string;
  rows: { id: string; title: string; meta: string; amount?: string; onPress?: () => void }[];
  loading: boolean;
  error?: string;
  empty: string;
  onBack: () => void;
}) {
  return (
    <View className="gap-2" style={{ maxHeight: 360 }}>
      <Text className="font-sans-bold text-base">{title}</Text>
      {error ? <InlineError message={error} /> : null}
      {loading ? (
        <RowGroup>
          <EntityRowSkeleton count={2} />
        </RowGroup>
      ) : !rows.length ? (
        <Text className="py-3 text-sm text-muted-foreground">{empty}</Text>
      ) : (
        <ScrollView className="rounded-2xl border border-border">
          {rows.map((row, index) => (
            <View key={row.id} className={index ? 'border-t border-border' : undefined}>
              <EntityRow icon={FileText} name={row.title} meta={row.meta} amount={row.amount} onPress={row.onPress} />
            </View>
          ))}
        </ScrollView>
      )}
      <View className="flex-row">
        <PrimaryButton label="Back" variant="outline" onPress={onBack} />
      </View>
    </View>
  );
}
