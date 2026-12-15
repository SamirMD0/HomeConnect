import { useRef, useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { BadgeCheck, Ban, Check, Landmark } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { BottomSheet, DockedBar, InfoRows, InlineError, MoneyHero, PrimaryButton, StatusPill, displayDate } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { useFunds } from '../funds/useFunds';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { AdminCloudOnly } from './ChequeParts';
import { queueChequeDecision } from './cheque-actions';
import { chequeDecisionPayload, chequeDecisions, chequeStatus, depositBoxes, type ChequeDecision } from './cheque-model';
import { useOwner } from './useOwner';
import { formatMoney } from '@shared/money-format';

const TITLES: Record<ChequeDecision, string> = { deposit: 'Deposit cheque', clear: 'Cheque cleared', bounce: 'Cheque bounced' };

/** One cheque from the PC register, with the admin's deposit, clear and bounce. */
export function ChequeDetailScreen() {
  return (
    <AdminCloudOnly title="Cheque">
      <Detail />
    </AdminCloudOnly>
  );
}

function Detail() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const owner = useOwner();
  const funds = useFunds();
  const cheque = owner.data?.cheques.find((row) => row.id === id);
  const [decision, setDecision] = useState<ChequeDecision | null>(null);
  const [bankBoxId, setBankBoxId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string | null>(null);
  const submission = useRef<Submission | null>(null);
  if (!owner.data) return <Text className="p-4 text-sm text-muted-foreground">Waiting for the shop PC</Text>;
  if (!cheque) return <EmptyState title="Cheque" message="This cheque is not on this phone." />;
  const status = chequeStatus(cheque.status);
  const decisions = chequeDecisions(cheque);
  const banks = depositBoxes(funds.data?.boxes ?? [], cheque);
  const label = `${cheque.bankName} ${cheque.number} · ${formatMoney(cheque.amount, cheque.currency)}`;
  const photo = (held: boolean) => (held ? 'Attached on the PC' : 'None');

  const open = (next: ChequeDecision) => {
    setError(''); setReason(''); setBankBoxId(banks.length === 1 ? banks[0]!.id : ''); setDecision(next);
  };
  const confirm = async () => {
    if (!decision || saving) return;
    setError('');
    let action;
    try {
      action = chequeDecisionPayload(decision, cheque.id, { bankBoxId, reason });
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, action, randomUUID);
      const row = await queueChequeDecision(submission.current.key, action, label);
      setDecision(null);
      setQueued(row.id);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: `Cheque ${cheque.number}` }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          <MoneyHero label={cheque.customer?.name ?? cheque.supplier?.name ?? cheque.partyName} value={formatMoney(cheque.amount, cheque.currency)} />
          <StatusPill label={status.label} tone={status.tone} />
          {queued ? <OutboxStatus id={queued} /> : null}
          <InfoRows rows={[
            ['Bank', cheque.bankName], ['Number', cheque.number], ['Drawer', cheque.partyName],
            ['Due', displayDate(cheque.dueDate)], ['Issued', displayDate(cheque.issueDate)], ['Branch', cheque.branchName],
            ['Taken by', cheque.createdByName],
            ['Last change', cheque.lastChange ? [displayDate(cheque.lastChange.businessDate), cheque.lastChange.reason].filter(Boolean).join(' · ') : undefined],
            ['Front photo', photo(cheque.photos.front)], ['Back photo', photo(cheque.photos.back)],
          ]} />
        </ScrollView>
        {decisions.length && !queued ? (
          <DockedBar>
            {decisions.includes('bounce') ? <PrimaryButton label="Bounced" icon={Ban} variant="outline" onPress={() => open('bounce')} /> : null}
            {decisions.includes('deposit') ? <PrimaryButton testID="cheque-deposit" label="Deposit" icon={Landmark} onPress={() => open('deposit')} /> : null}
            {decisions.includes('clear') ? <PrimaryButton testID="cheque-clear" label="Cleared" icon={BadgeCheck} tone="success" onPress={() => open('clear')} /> : null}
          </DockedBar>
        ) : queued ? (
          <DockedBar>
            <PrimaryButton label="Done" icon={Check} onPress={() => router.back()} />
          </DockedBar>
        ) : null}
      </View>
      <BottomSheet
        visible={Boolean(decision)}
        onClose={() => (saving ? undefined : setDecision(null))}
        title={decision ? TITLES[decision] : undefined}
        footer={decision ? (
          <PrimaryButton testID="cheque-confirm" label={decision === 'deposit' ? 'Confirm deposit' : decision === 'clear' ? 'Confirm cleared' : 'Confirm bounce'}
            tone={decision === 'bounce' ? 'danger' : decision === 'clear' ? 'success' : 'brand'} loading={saving} onPress={() => void confirm()} />
        ) : null}
      >
        <View className="gap-4">
          <Text className="font-sans-semibold text-base text-foreground">{label}</Text>
          {error ? <InlineError message={error} /> : null}
          {decision === 'deposit' ? (
            banks.length ? (
              <ChoiceChips label="Bank box" options={banks.map((box) => ({ value: box.id, label: box.name }))} value={bankBoxId} onChange={setBankBoxId} />
            ) : (
              <Text className="text-sm text-muted-foreground">{`No ${cheque.currency} bank box in this branch on this phone`}</Text>
            )
          ) : null}
          {decision === 'bounce' ? <AppInput label="Reason" required testID="cheque-bounce-reason" value={reason} onChangeText={setReason} /> : null}
          {decision === 'clear' ? <Text className="text-sm text-foreground">The bank paid this cheque.</Text> : null}
        </View>
      </BottomSheet>
    </>
  );
}
