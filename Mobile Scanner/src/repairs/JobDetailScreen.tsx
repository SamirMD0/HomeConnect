import { useRef, useState, type ReactNode } from 'react';
import { Stack, useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { ArrowRight, Ban, Camera, Check, HandCoins, MessageCircle, PackageCheck, Pencil, Phone, RotateCcw } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { useSession } from '../session/SessionProvider';
import { BottomSheet, DockedBar, InfoRows, InlineError, PrimaryButton, StatusPill, displayDate } from '../kit';
import { openContact } from '../lookup/screens/CustomersScreen';
import { ChoiceChips } from '../funds/FundsParts';
import { PartialQueueError } from '../funds/funds-actions';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { callUrl, whatsAppUrl } from './RepairParts';
import { JobPage } from './RepairForm';
import { ROUTING_LABELS } from './repair-answers';
import { queueJobCancel, queueJobPhotos, queueJobReopen } from './repair-actions';
import { useDevicePhotos } from './useDevicePhotos';
import {
  MAX_NEW_PHOTOS, OPEN_STATUSES, REOPEN_STATUSES, REQUEST_TYPE_LABELS, STATUS_LABELS, WARRANTY_LABELS, allowedMoves, canCancel, canHandBack,
  canReopen, cancelPayload, companyOf, jobLabel, jobStatus, modelOf, reopenPayload, statusDay, unitsOf,
  type JobStatus, type PhotoStage, type ServiceJobRecord,
} from './repair-model';

type Sheet = 'photos' | 'cancel' | 'reopen';
const TITLES: Record<Sheet, string> = { photos: 'Photos', cancel: 'Cancel job', reopen: 'Reopen job' };
const money = (value: string | null, currency: 'USD' | 'LBP') => (value == null ? undefined : formatMoney(value, currency));

/** What people open a repair for, in full-strength text: label on its own small line, the answer under it. */
function Fact({ label, value, strong, children }: { label: string; value?: string; strong?: boolean; children?: ReactNode }) {
  return (
    <View className={strong ? 'gap-0.5 px-4 pb-2 pt-3' : 'flex-row items-center gap-3 px-4 py-2'}>
      <Text className={strong ? 'text-sm text-foreground' : 'w-24 text-sm text-foreground'}>{label}</Text>
      {children ?? <Text className={strong ? 'font-sans-bold text-xl text-foreground' : 'flex-1 font-sans-bold text-base text-foreground'} style={{ writingDirection: 'auto', textAlign: 'left' }}>{value}</Text>}
    </View>
  );
}

/** One repair job from the PC, with the moves the PC allows this user. */
export function JobDetailScreen() {
  return <JobPage title="Repair">{(job, role) => <Job key={job.id} job={job} role={role} />}</JobPage>;
}

function Job({ job, role }: { job: ServiceJobRecord; role: string }) {
  const router = useRouter();
  const session = useSession();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [target, setTarget] = useState<JobStatus | null>(null);
  const [reason, setReason] = useState('');
  const [stage, setStage] = useState<PhotoStage>('intake');
  const [error, setError] = useState('');
  const { photos, setPhotos, take: takePhoto } = useDevicePhotos(setError);
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[]>([]);
  const submission = useRef<Submission | null>(null);
  const status = jobStatus(job.status);
  const moves = allowedMoves(job.status, role);
  const update = (to?: JobStatus) => router.push({ pathname: '/(tabs)/home/repair-status/[id]', params: { id: job.id, ...(to ? { to } : {}) } });
  const label = jobLabel(job);
  const canPay = session.can('payments.create');
  const ready = job.status === 'READY_FOR_PICKUP';

  const open = (next: Sheet) => {
    setError(''); setReason(''); setTarget(null); setPhotos([]);
    if (next === 'photos') setStage(ready || OPEN_STATUSES.includes(job.status) === false ? 'delivery' : 'intake');
    setSheet(next);
  };
  /** Builds the action for the open sheet, then queues it once (a retry reuses the same key). */
  const confirm = async () => {
    if (!sheet || saving) return;
    setError('');
    let run: (key: string) => Promise<{ id: string } | { id: string }[]>;
    let content: unknown;
    try {
      if (sheet === 'cancel') {
        const payload = cancelPayload(job, reason, role);
        content = payload; run = (key) => queueJobCancel(key, payload, label);
      } else if (sheet === 'reopen') {
        if (!target) throw new Error('Choose the status to reopen it at.');
        const payload = reopenPayload(job, target, reason, role);
        content = payload; run = (key) => queueJobReopen(key, payload, label);
      } else {
        if (!photos.length) throw new Error('Take a photo first.');
        content = { job: job.id, stage, photos }; run = (key) => queueJobPhotos(key, job.id, stage, photos, label);
      }
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, content, randomUUID);
      const rows = await run(submission.current.key);
      setQueued((current) => [...current, ...(Array.isArray(rows) ? rows : [rows]).map((row) => row.id)]);
      setSheet(null);
    } catch (failure) {
      if (failure instanceof PartialQueueError) setQueued((current) => [...current, ...failure.rows.map((row) => row.id)]);
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const phone = job.customer.phone;
  const day = statusDay(job);
  return (
    <>
      <Stack.Screen options={{ title: 'Repair' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-24 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          <View className="overflow-hidden rounded-2xl border border-border bg-card" testID="repair-facts">
            <Fact label="Product" strong value={unitsOf(job) > 1 ? `${(job.product ?? job.manualProduct)?.name ?? 'Device'} × ${unitsOf(job)}` : (job.product ?? job.manualProduct)?.name ?? 'Device'} />
            <Fact label="Model" value={modelOf(job) ?? 'Not written'} />
            <Fact label="Customer" value={job.customer.name} />
            <Fact label="Company" value={companyOf(job) ?? 'Not chosen yet'} />
            <Fact label="Status"><StatusPill label={status.label} tone={status.tone} /></Fact>
            <Fact label={day[0]} value={day[1]} />
          </View>
          {queued.map((row) => (
            <OutboxStatus key={row} id={row} />
          ))}
          {phone ? (
            <View className="flex-row gap-3">
              <View className="flex-1"><PrimaryButton label="Call" icon={Phone} variant="outline" size="compact" onPress={() => openContact(callUrl(phone))} /></View>
              <View className="flex-1"><PrimaryButton label="WhatsApp" icon={MessageCircle} variant="outline" size="compact" onPress={() => openContact(whatsAppUrl(phone))} /></View>
            </View>
          ) : null}
          <InfoRows rows={[
            ['Reported problem', job.issueDescription],
            ['Debit note', job.returnNote ? `${formatMoney(job.returnNote.amount, job.returnNote.currency)}${job.returnNote.status === 'ACTIVE' ? ", in the supplier's account" : ", removed from the supplier's account"}` : undefined],
            ['Brand', (job.product ?? job.manualProduct)?.brand], ['Serial number', job.serialNumber], ['Accessories received', job.accessoriesReceived],
            ['Product notes', job.manualProduct?.notes],
            ['Service type', REQUEST_TYPE_LABELS[job.requestType]], ['Requested part', job.requestedPartName],
            ['Repair route', job.routingDecision ? ROUTING_LABELS[job.routingDecision] : 'Not decided yet'], ['Taken by', job.repairBy?.fullName],
            ['Warranty', [WARRANTY_LABELS[job.warrantyStatus], job.warrantyProvider, job.warrantyExpiresAt ? `until ${displayDate(job.warrantyExpiresAt)}` : null].filter(Boolean).join(' · ')],
            ['Estimate', money(job.estimatedPrice, job.currency)], ['Final charge', money(job.finalPrice, job.currency) ?? (job.warrantyStatus === 'UNDER_WARRANTY' ? 'Free (warranty)' : undefined)],
            ['Received', displayDate(job.serviceCreatedDate)], ['Home visit', job.homeVisitScheduledDate ? displayDate(job.homeVisitScheduledDate) : undefined],
            ['Sent to the company', job.sentToCompanyDate ? displayDate(job.sentToCompanyDate) : undefined],
            ['Back from the company', job.receivedFromCompanyDate ? displayDate(job.receivedFromCompanyDate) : undefined],
            ['Returned to the company', job.returnedToCompanyDate ? displayDate(job.returnedToCompanyDate) : undefined],
            ['Returned to customer', job.returnedToCustomerDate ? displayDate(job.returnedToCustomerDate) : undefined],
            ['Received by', job.createdByName], ['Repair number', job.jobNumber],
            ['Last change', job.lastChange ? `${STATUS_LABELS[job.lastChange.status] ?? job.lastChange.status} · ${job.lastChange.byName} · ${displayDate(job.lastChange.at)}` : undefined],
            ['Cancellation note', job.cancelledReason === 'No reason given' ? undefined : job.cancelledReason], ['Notes', job.notes],
            ['Photos', `${job.photos.intake} received · ${job.photos.delivery} handed back, on the shop PC`],
          ]} />
          <View className="flex-row flex-wrap gap-2">
            <View className="min-w-32 flex-1"><PrimaryButton testID="repair-edit" label="Edit" icon={Pencil} variant="outline" size="compact"
              onPress={() => router.push({ pathname: '/(tabs)/home/repair-edit/[id]', params: { id: job.id } })} /></View>
            <View className="min-w-32 flex-1"><PrimaryButton label="Photos" icon={Camera} variant="outline" size="compact" onPress={() => open('photos')} /></View>
            {canPay ? (
              <View className="min-w-32 flex-1">
                <PrimaryButton testID="repair-pay" label="New receipt" icon={HandCoins} variant="outline" size="compact"
                  onPress={() => router.push({ pathname: '/(tabs)/sell/collect/[id]', params: { id: job.customer.id } })} />
              </View>
            ) : null}
            {canCancel(job.status, role) ? <View className="min-w-32 flex-1"><PrimaryButton label="Cancel job" icon={Ban} variant="outline" size="compact" onPress={() => open('cancel')} /></View> : null}
          </View>
        </ScrollView>
        {moves.length || canReopen(job.status, role) ? (
          <DockedBar>
            {moves.length > (ready ? 1 : 0) ? <PrimaryButton testID="repair-move" label="Update status" icon={ArrowRight} variant={ready ? 'outline' : 'solid'} onPress={() => update()} /> : null}
            {ready && canHandBack(job.status, role) ? <PrimaryButton testID="repair-hand-back" label="Hand back" icon={PackageCheck} tone="success" onPress={() => update('DELIVERED_TO_CUSTOMER')} /> : null}
            {canReopen(job.status, role) ? <PrimaryButton label="Reopen" icon={RotateCcw} onPress={() => open('reopen')} /> : null}
          </DockedBar>
        ) : null}
      </View>
      <BottomSheet
        visible={Boolean(sheet)}
        onClose={() => (saving ? undefined : setSheet(null))}
        title={sheet ? TITLES[sheet] : undefined}
        footer={sheet ? (
          <PrimaryButton testID="repair-confirm" label={sheet === 'cancel' ? 'Cancel job' : sheet === 'photos' ? 'Send photos' : 'Save'}
            icon={Check} tone={sheet === 'cancel' ? 'danger' : 'brand'} loading={saving} onPress={() => void confirm()} />
        ) : null}
      >
        <View className="gap-4">
          <Text className="font-sans-semibold text-base text-foreground">{label}</Text>
          {error ? <InlineError message={error} /> : null}
          {sheet === 'photos' ? (
            <>
              <ChoiceChips<PhotoStage> label="Stage" options={[{ value: 'intake', label: 'Received' }, { value: 'delivery', label: 'Handed back' }]} value={stage} onChange={setStage} />
              <Text className="text-sm text-muted-foreground">{photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'} ready` : 'No photo yet'}</Text>
              {photos.length < MAX_NEW_PHOTOS ? <PrimaryButton size="compact" label="Take photo" icon={Camera} variant="outline" onPress={() => void takePhoto()} /> : null}
            </>
          ) : null}
          {sheet === 'cancel' || sheet === 'reopen' ? <AppInput label="Note (optional)" value={reason} onChangeText={setReason} /> : null}
          {sheet === 'reopen' ? (
            <ChoiceChips label="Reopen at" options={REOPEN_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] }))} value={target} onChange={setTarget} />
          ) : null}
        </View>
      </BottomSheet>
    </>
  );
}
