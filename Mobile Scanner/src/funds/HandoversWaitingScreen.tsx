import { useRef, useState } from 'react';
import { Stack } from 'expo-router';
import { RefreshControl, ScrollView, View } from 'react-native';
import { Check, X } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { actionMessage } from '../offline/outbox';
import { useOutbox } from '../offline/useOutbox';
import { refreshFromUser } from '../offline/sync-status';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet, InlineError, PrimaryButton, RowGroup, displayDate } from '../kit';
import { AsOf, CloudOnly, fundsMoney } from './FundsParts';
import { queueHandoverDecision } from './funds-actions';
import { handoversToDecide, rejectPayload, type HandoverFigure } from './funds-model';
import { useFunds } from './useFunds';

/** Handovers waiting for my decision (admin, or keeper of the receiving box). The PC checks who may decide. */
export function HandoversWaitingScreen() {
  return (
    <CloudOnly>
      <Waiting />
    </CloudOnly>
  );
}

function Waiting() {
  const colors = useColors();
  const funds = useFunds();
  const outbox = useOutbox();
  const [rejecting, setRejecting] = useState<HandoverFigure | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const keys = useRef(new Map<string, string>());
  const { list: waiting, updatedAt, known } = handoversToDecide(funds.data?.myCash, funds.data?.summary);
  if (!funds.isAdmin && !waiting.length) return <EmptyState title="Handovers" message="No handovers are waiting for you." />;
  // My own decision on a voucher, once queued, until the PC's figure drops it.
  const decided = (voucherId: string) =>
    outbox.data?.find((row) => (row.type === 'treasury_handover.confirm' || row.type === 'treasury_handover.reject') && JSON.parse(row.payload || '{}').voucherId === voucherId);
  const decide = async (handover: HandoverFigure, decision: { confirm: true } | { reject: string }) => {
    setError('');
    try {
      const kind = 'confirm' in decision ? 'confirm' : 'reject';
      const key = `${handover.id}:${kind}`;
      if (!keys.current.has(key)) keys.current.set(key, (await import('expo-crypto')).randomUUID());
      await queueHandoverDecision(keys.current.get(key)!, handover.id, decision, `${handover.number} · ${fundsMoney(handover.amount, handover.currency)}`);
      setRejecting(null);
      setReason('');
    } catch (failure) {
      setError((failure as Error).message);
    }
  };
  return (
    <>
      <Stack.Screen options={{ title: 'Handovers waiting' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-8 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
        refreshControl={<RefreshControl refreshing={false} tintColor={colors.primary} onRefresh={() => void refreshFromUser()} />}
      >
        {error ? <InlineError message={error} /> : null}
        <AsOf at={updatedAt} />
        {known && !waiting.length ? <Text className="text-sm text-muted-foreground">No handovers waiting</Text> : null}
        {waiting.length ? (
          <RowGroup>
            {waiting.map((handover) => {
              const row = decided(handover.id);
              return (
                <View key={handover.id} testID={`waiting-${handover.id}`} className="gap-3 px-4 py-3">
                  <View className="flex-row items-start justify-between gap-3">
                    <View className="flex-1 gap-0.5">
                      <Text className="font-sans-semibold text-base text-foreground" style={{ writingDirection: 'auto' }}>{handover.senderName ?? handover.fromBoxName ?? 'Staff'}</Text>
                      <Text className="text-xs text-muted-foreground">{[handover.number, displayDate(handover.businessDate), handover.toBoxName].filter(Boolean).join(' · ')}</Text>
                      {handover.reason ? <Text className="text-xs text-muted-foreground" style={{ writingDirection: 'auto' }}>{handover.reason}</Text> : null}
                    </View>
                    <Text className="font-sans-bold text-base text-foreground">{fundsMoney(handover.amount, handover.currency)}</Text>
                  </View>
                  {row ? (
                    <Text className="text-sm text-muted-foreground">{`${row.type.endsWith('confirm') ? 'Confirm' : 'Reject'}: ${actionMessage(row)}`}</Text>
                  ) : handover.canDecide ? (
                    <View className="flex-row gap-3">
                      <PrimaryButton label="Reject" icon={X} variant="outline" onPress={() => setRejecting(handover)} />
                      <PrimaryButton testID={`confirm-${handover.id}`} label="Confirm" icon={Check} tone="success" onPress={() => void decide(handover, { confirm: true })} />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </RowGroup>
        ) : null}
      </ScrollView>
      <BottomSheet
        visible={Boolean(rejecting)}
        onClose={() => setRejecting(null)}
        title="Reject handover"
        footer={
          <PrimaryButton
            label="Reject"
            icon={X}
            tone="danger"
            onPress={() => {
              if (!rejecting) return;
              try {
                rejectPayload(rejecting.id, reason);
              } catch (failure) {
                setError((failure as Error).message);
                return;
              }
              void decide(rejecting, { reject: reason });
            }}
          />
        }
      >
        <AppInput label="Reason" required value={reason} onChangeText={setReason} />
      </BottomSheet>
    </>
  );
}
