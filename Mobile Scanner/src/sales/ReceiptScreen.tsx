import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Printer, Share2 } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { getPaymentReceipt, getReceiptBusiness } from '../api/sales-write-api';
import { useLookup } from '../lookup/useLookup';
import { Text } from '../components/ui/text';
import { exportPaymentReceipt } from './receipt-export';
import { paymentReceiptHtml } from './receipt-html';
import { methodName, receiptRef } from './payment-model';
import { cleanDescription } from '../customers/customer-model';
import { cloudReceipt } from '../offline/cloud-figures';
import { ownerKey } from '../offline/outbox';
import { openLocalDb } from '../offline/expo-db';
import { FigureUpdated } from '../offline/figure-ui';
import { EntityRowSkeleton, HeaderIcon, InlineError, Paper, PaperLine, PaperRule, StatusPill, displayDate } from '../kit';

/**
 * Payment receipt as a paper slip: shop, amount, who and when, how the PC
 * allocated it and what is left. Share (PDF) and Print sit in the header;
 * both refresh from the PC first so a voided payment prints as VOID.
 */
export function ReceiptScreen() {
  const { id = '', actionId } = useLocalSearchParams<{ id: string; actionId?: string }>(),
    { client, key, session } = useLookup();
  const stored = () => cloudReceiptDb();
  async function cloudReceiptDb() {
    if (!session.cloudPairing || !session.branch.selected) throw new Error('Pair this phone and select a branch.');
    return cloudReceipt(await openLocalDb(), ownerKey(session.cloudPairing), session.branch.selected.id, id, actionId);
  }
  const receipt = useQuery({
    queryKey: key('payment-receipt', { id }),
    queryFn: () =>
      session.mode === 'cloud'
        ? stored().then((value) => ({ ...value.payment, cloudUpdatedAt: value.updatedAt }) as Awaited<ReturnType<typeof getPaymentReceipt>>)
        : getPaymentReceipt(client, id),
  });
  const business = useQuery({
    queryKey: key('receipt-business', session.mode === 'cloud' ? { id, actionId } : undefined),
    queryFn: () =>
      session.mode === 'cloud'
        ? stored().then((value) => value.business as Awaited<ReturnType<typeof getReceiptBusiness>>)
        : getReceiptBusiness(client),
  });
  const [busy, setBusy] = useState<'share' | 'print' | null>(null),
    [error, setError] = useState('');

  /** Re-fetch before export so a subsequently voided payment is marked VOID. */
  const fresh = async () => {
    const [latest, shop] = await Promise.all([receipt.refetch(), business.refetch()]);
    if (latest.error || shop.error || !latest.data || !shop.data)
      throw new Error('Connect to the shop PC to refresh this receipt before sharing.');
    return { latest: latest.data, shop: shop.data };
  };
  const run = async (kind: 'share' | 'print') => {
    if (busy || !receipt.data || !business.data) return;
    setBusy(kind);
    setError('');
    try {
      if (kind === 'share') {
        if (!(await Sharing.isAvailableAsync())) throw new Error('File sharing is unavailable on this device.');
        const { latest, shop } = await fresh();
        await exportPaymentReceipt(latest, shop, {
          isAvailableAsync: Sharing.isAvailableAsync,
          printToFileAsync: Print.printToFileAsync,
          shareAsync: Sharing.shareAsync,
        });
      } else {
        const { latest, shop } = await fresh();
        await Print.printAsync({ html: paymentReceiptHtml(latest, shop) });
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      // Keep the file in Expo's cache so the receiving app can finish opening it.
      setBusy(null);
    }
  };
  const data = receipt.data;
  const ready = Boolean(data && business.data);
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Receipt',
          headerRight: () => (
            <>
              <HeaderIcon label="Share receipt PDF" icon={Share2} onPress={() => void run('share')} busy={busy === 'share'} disabled={!ready} />
              <HeaderIcon label="Print receipt" icon={Printer} onPress={() => void run('print')} busy={busy === 'print'} disabled={!ready} />
            </>
          ),
        }}
      />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-28 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 560, alignSelf: 'center' }}
        refreshControl={
          <RefreshControl
            refreshing={receipt.isRefetching || business.isRefetching}
            onRefresh={() => {
              void receipt.refetch();
              void business.refetch();
            }}
          />
        }
      >
        {receipt.isError ? <InlineError message={receipt.error?.message ?? 'Receipt not loaded'} onRetry={() => void receipt.refetch()} /> : null}
        {business.isError ? <InlineError message={business.error?.message ?? 'Shop details not loaded'} onRetry={() => void business.refetch()} /> : null}
        {error ? <InlineError message={error} /> : null}
        {session.mode === 'cloud' ? <Text className="text-[13px] text-muted-foreground">Saved when the PC applied it</Text> : null}
        <FigureUpdated at={(receipt.data as { cloudUpdatedAt?: string } | undefined)?.cloudUpdatedAt} />
        {!data && !receipt.isError ? (
          <View className="overflow-hidden rounded-2xl border border-border">
            <EntityRowSkeleton count={3} />
          </View>
        ) : null}
        {data ? (
          <Paper>
            <View className="items-center gap-1">
              <Text className="font-sans-bold text-base text-slate-900">{business.data?.shopName ?? 'Home Connect'}</Text>
              <Text className="text-xs text-slate-500">Payment receipt</Text>
              {data.voidedAt ? <StatusPill label="VOID" tone="danger" className="mt-1" /> : null}
            </View>
            <PaperRule />
            <View className="items-center gap-0.5 py-1">
              <Text className="text-xs text-slate-500">Amount received</Text>
              <Text className="font-sans-extrabold text-3xl text-slate-900" style={{ fontVariant: ['tabular-nums'] }}>
                {formatMoney(data.totalAmount, data.currency)}
              </Text>
            </View>
            <PaperRule />
            <PaperLine label="Customer" value={data.customer?.name ?? 'Walk-in customer'} />
            <PaperLine label="Date" value={displayDate(data.paymentDate)} />
            <PaperLine label="Method" value={methodName(data.paymentMethod)} />
            <PaperLine label="Received by" value={data.receivedBy.name} />
            {data.allocations.length ? (
              <>
                <PaperRule />
                <Text className="pb-1 font-sans-semibold text-xs uppercase tracking-wider text-slate-500">Paid towards</Text>
                {data.allocations.map((row) => (
                  <PaperLine key={row.id} label={cleanDescription(row.description)} value={formatMoney(row.paymentAmount, row.paymentCurrency)} />
                ))}
              </>
            ) : null}
            {data.remainingBalances.length ? (
              <>
                <PaperRule />
                <Text className="pb-1 font-sans-semibold text-xs uppercase tracking-wider text-slate-500">Left after this</Text>
                {data.remainingBalances.map((row) => (
                  <PaperLine key={row.obligationId} label={cleanDescription(row.description)} value={formatMoney(row.amount, row.currency)} />
                ))}
              </>
            ) : null}
            <PaperRule />
            <Text className="text-center text-[11px] text-slate-400" selectable>
              {receiptRef(data)}
            </Text>
          </Paper>
        ) : null}
      </ScrollView>
    </>
  );
}
