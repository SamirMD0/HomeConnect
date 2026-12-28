import { useRef, useState } from 'react';
import { Stack, useRouter } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Check, X } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { actionMessage } from '../offline/outbox';
import { useOutbox } from '../offline/useOutbox';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet, EntityRow, InlineError, PrimaryButton, RowGroup, SectionHeader, displayDate } from '../kit';
import { AsOf, fundsMoney } from '../funds/FundsParts';
import { queueHandoverDecision } from '../funds/funds-actions';
import type { HandoverFigure } from '../funds/funds-model';
import { NeedsCloud } from '../transfers/TransferParts';
import { queueReview, returnLabel } from './return-actions';
import { approvePayload, askedPlace, rejectReturnPayload, reviewedPayload, conditionLabel, type ReturnRecord, type ReturnRequestRecord } from './return-model';
import { returnMoney } from './ReturnParts';
import { useReturns } from './useReturns';
import { CheckRow } from '../screens/CheckRow';
import { useWarehouses } from '../warehouses/WarehouseParts';

/** The admin's inbox: late returns to approve or reject, accountant returns to review, handovers, and open shortages (read-only). */
export function ApprovalsScreen() {
  return (
    <NeedsCloud title="Approvals">
      <Inbox />
    </NeedsCloud>
  );
}

type Sheet = { kind: 'approve' | 'reject'; request: ReturnRequestRecord } | { kind: 'reject-handover'; handover: HandoverFigure } | null;

function Inbox() {
  const colors = useColors(), router = useRouter();
  const query = useReturns();
  const warehouses = useWarehouses().data ?? null;
  const outbox = useOutbox();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [reason, setReason] = useState('');
  const [windowReason, setWindowReason] = useState('');
  const [allowLate, setAllowLate] = useState(false);
  const [error, setError] = useState('');
  const keys = useRef(new Map<string, string>());
  if (!query.data) return <Text className="p-4 text-sm text-muted-foreground">Not synced yet</Text>;
  if (!query.data.approver) return <EmptyState title="Approvals" message="Only admins can decide these." />;
  const { inbox, handovers, approvals } = query.data;
  const shortages = approvals?.response.shortages ?? [];
  const key = async (name: string) => {
    if (!keys.current.has(name)) keys.current.set(name, (await import('expo-crypto')).randomUUID());
    return keys.current.get(name)!;
  };
  // My own queued decision on a record, until the PC's copy drops it from the inbox.
  const queued = (type: string, field: string, id: string) =>
    outbox.data?.find((row) => row.type === type && JSON.parse(row.payload || '{}')[field] === id && row.local_status !== 'refused' && row.local_status !== 'failed');
  const close = () => { setSheet(null); setReason(''); setWindowReason(''); setAllowLate(false); setError(''); };
  const guard = async (work: () => Promise<unknown>) => {
    setError('');
    try { await work(); close(); } catch (failure) { setError((failure as Error).message); }
  };
  const approve = (request: ReturnRequestRecord) => guard(async () => {
    const payload = approvePayload(request, reason, windowReason, request.windowExpired && allowLate);
    await queueReview(await key(`${request.id}:approve:${JSON.stringify(payload)}`), payload, returnLabel(request.salesOrder.orderNumber, request.totalIncVat, request.currency));
  });
  const reject = (request: ReturnRequestRecord) => guard(async () => {
    const payload = rejectReturnPayload(request, reason);
    await queueReview(await key(`${request.id}:reject:${JSON.stringify(payload)}`), payload, returnLabel(request.salesOrder.orderNumber, request.totalIncVat, request.currency));
  });
  const reviewed = (record: ReturnRecord) => guard(async () => {
    await queueReview(await key(`${record.id}:reviewed`), reviewedPayload(record.id), returnLabel(record.salesOrder.orderNumber, record.totalIncVat, record.currency));
  });
  const confirmHandover = (handover: HandoverFigure) => guard(async () => {
    await queueHandoverDecision(await key(`${handover.id}:confirm`), handover.id, { confirm: true }, `${handover.number} · ${fundsMoney(handover.amount, handover.currency)}`);
  });
  const rejectHandover = (handover: HandoverFigure) => guard(async () => {
    await queueHandoverDecision(await key(`${handover.id}:reject`), handover.id, { reject: reason }, `${handover.number} · ${fundsMoney(handover.amount, handover.currency)}`);
  });
  const status = (row: { type: string; local_status: string } & Parameters<typeof actionMessage>[0]) => <Text className="text-sm text-muted-foreground">{actionMessage(row)}</Text>;
  const nothing = !inbox.pending.length && !inbox.review.length && !handovers.list.length;
  return (
    <>
      <Stack.Screen options={{ title: 'Approvals' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-8 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
      >
        {error && !sheet ? <InlineError message={error} /> : null}
        {nothing ? <Text className="text-sm text-muted-foreground">Nothing is waiting for you.</Text> : null}

        {inbox.pending.length ? <SectionHeader title={`Late returns · ${inbox.pending.length}`} /> : null}
        {inbox.pending.length ? (
          <RowGroup>
            {inbox.pending.map((request) => {
              const row = queued('sales_return.review', 'requestId', request.id);
              return (
                <View key={request.id} testID={`approval-${request.id}`} className="gap-3 px-4 py-3">
                  <View className="flex-row items-start justify-between gap-3">
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="font-sans-semibold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>{request.customer?.name ?? 'Walk-in customer'}</Text>
                      <Text className="text-xs text-muted-foreground">{[request.salesOrder.orderNumber, `${request.requestedByName}`, displayDate(request.requestedAt)].join(' · ')}</Text>
                      {request.lines.map((line, index) => (
                        <Text key={index} className="text-xs text-muted-foreground" style={{ writingDirection: 'auto' }}>{[`${line.quantity} × ${line.productName}`, conditionLabel(line.stockDisposition), askedPlace(line, warehouses)].filter(Boolean).join(' · ')}</Text>
                      ))}
                      <Text className="text-xs text-muted-foreground" style={{ writingDirection: 'auto' }}>{request.reason}</Text>
                      {request.approvalMessages.map((message) => <Text key={message} className="text-xs text-amber-700">{message}</Text>)}
                    </View>
                    <Text className="font-sans-bold text-base text-foreground">{returnMoney(request.totalIncVat, request.currency)}</Text>
                  </View>
                  {row ? status(row) : (
                    <View className="flex-row gap-3">
                      <PrimaryButton testID={`reject-${request.id}`} label="Reject" icon={X} variant="outline" onPress={() => setSheet({ kind: 'reject', request })} />
                      <PrimaryButton testID={`approve-${request.id}`} label="Approve" icon={Check} tone="success" onPress={() => (request.windowExpired ? setSheet({ kind: 'approve', request }) : void approve(request))} />
                    </View>
                  )}
                </View>
              );
            })}
          </RowGroup>
        ) : null}

        {inbox.review.length ? <SectionHeader title={`Returns to review · ${inbox.review.length}`} /> : null}
        {inbox.review.length ? (
          <RowGroup>
            {inbox.review.map((record) => {
              const row = queued('sales_return.review', 'salesReturnId', record.id);
              return (
                <View key={record.id} testID={`review-${record.id}`} className="gap-3 px-4 py-3">
                  <EntityRow name={record.customer?.name ?? 'Walk-in customer'} meta={[record.returnNumber, `posted by ${record.processedByName}`, displayDate(record.processedAt)].join(' · ')}
                    amount={returnMoney(record.totalIncVat, record.currency)} onPress={() => router.push({ pathname: '/(tabs)/home/return/[id]', params: { id: record.id, kind: 'return' } })} />
                  {row ? status(row) : <PrimaryButton testID={`reviewed-${record.id}`} label="Mark as reviewed" icon={Check} variant="outline" onPress={() => void reviewed(record)} />}
                </View>
              );
            })}
          </RowGroup>
        ) : null}

        {handovers.list.length ? <SectionHeader title={`Handovers waiting · ${handovers.list.length}`} /> : null}
        {handovers.list.length ? (
          <RowGroup>
            {handovers.list.map((handover) => {
              const row = queued('treasury_handover.confirm', 'voucherId', handover.id) ?? queued('treasury_handover.reject', 'voucherId', handover.id);
              return (
                <View key={handover.id} testID={`handover-${handover.id}`} className="gap-3 px-4 py-3">
                  <View className="flex-row items-start justify-between gap-3">
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="font-sans-semibold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>{handover.senderName ?? handover.fromBoxName ?? 'Staff'}</Text>
                      <Text className="text-xs text-muted-foreground">{[handover.number, displayDate(handover.businessDate), handover.toBoxName].filter(Boolean).join(' · ')}</Text>
                    </View>
                    <Text className="font-sans-bold text-base text-foreground">{fundsMoney(handover.amount, handover.currency)}</Text>
                  </View>
                  {row ? status(row) : handover.canDecide ? (
                    <View className="flex-row gap-3">
                      <PrimaryButton label="Reject" icon={X} variant="outline" onPress={() => setSheet({ kind: 'reject-handover', handover })} />
                      <PrimaryButton testID={`confirm-${handover.id}`} label="Confirm" icon={Check} tone="success" onPress={() => void confirmHandover(handover)} />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </RowGroup>
        ) : null}

        {shortages.length ? <SectionHeader title={`Shortages · ${shortages.length}`} /> : null}
        {shortages.length ? (
          <RowGroup>
            {shortages.map((shortage) => (
              <View key={shortage.id} className="gap-0.5 px-4 py-3">
                <View className="flex-row items-start justify-between gap-3">
                  <Text className="min-w-0 flex-1 font-sans-semibold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>{shortage.userName ?? 'Staff'}</Text>
                  <Text className="font-sans-bold text-base text-red-700">{fundsMoney(shortage.amount, shortage.currency as 'USD' | 'LBP')}</Text>
                </View>
                <Text className="text-xs text-muted-foreground">{[shortage.branchName, displayDate(shortage.createdAt)].filter(Boolean).join(' · ')}</Text>
                <Text className="text-xs text-muted-foreground" style={{ writingDirection: 'auto' }}>{shortage.reason}</Text>
              </View>
            ))}
            <View className="px-4 py-3"><Text className="text-xs text-muted-foreground">Shortages are settled or written off on the shop PC.</Text></View>
          </RowGroup>
        ) : null}
        <AsOf at={approvals?.updatedAt ?? handovers.updatedAt} />
      </ScrollView>

      <BottomSheet
        visible={Boolean(sheet)}
        onClose={close}
        title={sheet?.kind === 'approve' ? 'Approve late return' : sheet?.kind === 'reject' ? 'Reject return' : 'Reject handover'}
        footer={
          sheet ? (
            <PrimaryButton
              label={sheet.kind === 'approve' ? 'Approve' : 'Reject'}
              icon={sheet.kind === 'approve' ? Check : X}
              tone={sheet.kind === 'approve' ? 'success' : 'danger'}
              disabled={sheet.kind === 'approve' && !allowLate}
              onPress={() => void (sheet.kind === 'reject-handover' ? rejectHandover(sheet.handover) : sheet.kind === 'approve' ? approve(sheet.request) : reject(sheet.request))}
            />
          ) : undefined
        }
      >
        <View className="gap-3">
          {sheet?.kind === 'approve' ? <Text className="text-sm text-muted-foreground">The return window has passed.</Text> : null}
          {sheet?.kind === 'approve' ? <CheckRow checked={allowLate} label="Allow this late return" onPress={() => setAllowLate((value) => !value)} /> : null}
          {sheet?.kind === 'approve' ? <AppInput label="Why is it allowed? (optional)" testID="approve-window-reason" value={windowReason} onChangeText={setWindowReason} /> : null}
          <AppInput label="Note (optional)" testID="approval-reason" value={reason} onChangeText={setReason} />
          {error ? <InlineError message={error} /> : null}
        </View>
      </BottomSheet>
    </>
  );
}
