import { useRef, useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { ArrowRight, Ban, Camera, Check, HandCoins, MessageCircle, PackageCheck, Pencil, Phone, RotateCcw } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { useSession } from '../session/SessionProvider';
import { BottomSheet, DockedBar, InfoRows, InlineError, PrimaryButton, StatusPill, displayDate } from '../kit';
import { openContact } from '../lookup/screens/CustomersScreen';
import { ChoiceChips } from '../funds/FundsParts';
import { PartialQueueError } from '../funds/funds-actions';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { prepareExpensePhoto } from '../funds/expense-photo';
import { RepairsCloudOnly, callUrl, whatsAppUrl } from './RepairParts';
import { queueHandBack, queueJobCancel, queueJobPhotos, queueJobReopen, queueJobStatus, queueJobUpdate } from './repair-actions';
import {
  MAX_NEW_PHOTOS, OPEN_STATUSES, REQUEST_TYPE_LABELS, STATUS_LABELS, WARRANTY_LABELS, allowedMoves, canCancel, canEditEstimate, canHandBack,
  canReopen, cancelPayload, deviceName, jobStatus, reopenPayload, statusPayload, updatePayload,
  type JobStatus, type PhotoStage, type ServiceJobRecord,
} from './repair-model';
import { useRepairs } from './useRepairs';

type Sheet = 'move' | 'handBack' | 'edit' | 'photos' | 'cancel' | 'reopen';
const TITLES: Record<Sheet, string> = { move: 'Move job', handBack: 'Hand back', edit: 'Notes and estimate', photos: 'Photos', cancel: 'Cancel job', reopen: 'Reopen job' };
const money = (value: string | null, currency: 'USD' | 'LBP') => (value == null ? undefined : formatMoney(value, currency));

/** One repair job from the PC, with the moves the PC allows this user. */
export function JobDetailScreen() {
  return (
    <RepairsCloudOnly title="Repair">
      <Detail />
    </RepairsCloudOnly>
  );
}

function Detail() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const repairs = useRepairs();
  const job = repairs.data?.find((row) => row.id === id);
  if (!repairs.data) return <Text className="p-4 text-sm text-muted-foreground">Not synced yet</Text>;
  if (!job) return <EmptyState title="Repair" message="This job is not on this phone." />;
  return <Job job={job} role={repairs.role} />;
}

function Job({ job, role }: { job: ServiceJobRecord; role: string }) {
  const router = useRouter();
  const session = useSession();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [target, setTarget] = useState<JobStatus | null>(null);
  const [edit, setEdit] = useState({ notes: '', estimate: '' });
  const [reason, setReason] = useState('');
  const [stage, setStage] = useState<PhotoStage>('intake');
  const [photos, setPhotos] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[]>([]);
  const submission = useRef<Submission | null>(null);
  const status = jobStatus(job.status);
  const moves = allowedMoves(job.status, role).filter((move) => move !== 'DELIVERED_TO_CUSTOMER');
  const label = `${job.jobNumber} · ${job.customer.name}`;
  const canPay = session.can('payments.create');
  const ready = job.status === 'READY_FOR_PICKUP';

  const open = (next: Sheet) => {
    setError(''); setReason(''); setTarget(null); setPhotos([]);
    if (next === 'edit') setEdit({ notes: job.notes ?? '', estimate: job.estimatedPrice ?? '' });
    if (next === 'photos') setStage(ready || OPEN_STATUSES.includes(job.status) === false ? 'delivery' : 'intake');
    setSheet(next);
  };
  const takePhoto = async () => {
    setError('');
    try {
      const access = await ImagePicker.requestCameraPermissionsAsync();
      if (!access.granted) return setError('Allow camera access to photograph the device');
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
      if (result.canceled || !result.assets[0]) return;
      const uri = await prepareExpensePhoto(result.assets[0]);
      setPhotos((current) => [...current, uri].slice(0, MAX_NEW_PHOTOS));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not add the photo');
    }
  };
  /** Builds the action for the open sheet, then queues it once (a retry reuses the same key). */
  const confirm = async () => {
    if (!sheet || saving) return;
    setError('');
    let run: (key: string) => Promise<{ id: string } | { id: string }[]>;
    let content: unknown;
    try {
      if (sheet === 'move' || sheet === 'handBack') {
        const to = sheet === 'handBack' ? 'DELIVERED_TO_CUSTOMER' : target;
        if (!to) throw new Error('Choose where the job goes.');
        const payload = statusPayload(job, to, role);
        const delivery = sheet === 'handBack' ? photos : [];
        content = { payload, delivery };
        run = (key) => (sheet === 'handBack' ? queueHandBack(key, payload, label, delivery) : queueJobStatus(key, payload, label));
      } else if (sheet === 'edit') {
        const payload = updatePayload(job, edit, role);
        content = payload; run = (key) => queueJobUpdate(key, payload, label);
      } else if (sheet === 'cancel') {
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
  return (
    <>
      <Stack.Screen options={{ title: job.jobNumber }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-24 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          <View className="gap-2">
            <Text className="font-sans-bold text-lg text-foreground" style={{ writingDirection: 'auto' }}>{job.customer.name}</Text>
            <Text className="text-sm text-muted-foreground" style={{ writingDirection: 'auto' }}>{deviceName(job)}</Text>
            <StatusPill label={status.label} tone={status.tone} />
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
            ['Fault', job.issueDescription], ['Serial number', job.serialNumber], ['Accessories', job.accessoriesReceived],
            ['Request', REQUEST_TYPE_LABELS[job.requestType]], ['Part', job.requestedPartName], ['Service centre', job.companyName],
            ['Warranty', [WARRANTY_LABELS[job.warrantyStatus], job.warrantyProvider, job.warrantyExpiresAt ? `until ${displayDate(job.warrantyExpiresAt)}` : null].filter(Boolean).join(' · ')],
            ['Estimate', money(job.estimatedPrice, job.currency)], ['Final price', money(job.finalPrice, job.currency)],
            ['Received', displayDate(job.serviceCreatedDate)], ['Sent', job.sentToCompanyDate ? displayDate(job.sentToCompanyDate) : undefined],
            ['Back from centre', job.receivedFromCompanyDate ? displayDate(job.receivedFromCompanyDate) : undefined],
            ['Handed back', job.returnedToCustomerDate ? displayDate(job.returnedToCustomerDate) : undefined],
            ['Taken in by', job.createdByName],
            ['Last change', job.lastChange ? `${STATUS_LABELS[job.lastChange.status] ?? job.lastChange.status} · ${job.lastChange.byName} · ${displayDate(job.lastChange.at)}` : undefined],
            ['Cancel reason', job.cancelledReason], ['Notes', job.notes],
            ['Photos', `${job.photos.intake} received · ${job.photos.delivery} handed back, on the shop PC`],
          ]} />
          <View className="flex-row flex-wrap gap-2">
            <View className="min-w-32 flex-1"><PrimaryButton label="Notes" icon={Pencil} variant="outline" size="compact" onPress={() => open('edit')} /></View>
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
        {moves.length || canHandBack(job.status, role) || canReopen(job.status, role) ? (
          <DockedBar>
            {moves.length ? <PrimaryButton testID="repair-move" label="Move" icon={ArrowRight} variant={canHandBack(job.status, role) ? 'outline' : 'solid'} onPress={() => open('move')} /> : null}
            {canHandBack(job.status, role) ? <PrimaryButton testID="repair-hand-back" label="Hand back" icon={PackageCheck} tone="success" onPress={() => open('handBack')} /> : null}
            {canReopen(job.status, role) ? <PrimaryButton label="Reopen" icon={RotateCcw} onPress={() => open('reopen')} /> : null}
          </DockedBar>
        ) : null}
      </View>
      <BottomSheet
        visible={Boolean(sheet)}
        onClose={() => (saving ? undefined : setSheet(null))}
        title={sheet ? TITLES[sheet] : undefined}
        footer={sheet ? (
          <PrimaryButton testID="repair-confirm" label={sheet === 'handBack' ? 'Returned to customer' : sheet === 'cancel' ? 'Cancel job' : sheet === 'photos' ? 'Send photos' : 'Save'}
            icon={Check} tone={sheet === 'cancel' ? 'danger' : sheet === 'handBack' ? 'success' : 'brand'} loading={saving} onPress={() => void confirm()} />
        ) : null}
      >
        <View className="gap-4">
          <Text className="font-sans-semibold text-base text-foreground">{label}</Text>
          {error ? <InlineError message={error} /> : null}
          {sheet === 'move' ? (
            <ChoiceChips label="Move to" options={moves.map((value) => ({ value, label: STATUS_LABELS[value] }))} value={target} onChange={setTarget} />
          ) : null}
          {sheet === 'handBack' ? (
            <>
              <Text className="text-sm text-foreground">
                {canPay ? 'The device goes back to the customer. Take any money with New receipt.' : 'The device goes back to the customer.'}
              </Text>
              <Text className="text-sm text-muted-foreground">{photos.length ? `${photos.length} handed-back photo${photos.length === 1 ? '' : 's'} ready` : 'No handed-back photo'}</Text>
              {photos.length < MAX_NEW_PHOTOS ? <PrimaryButton size="compact" testID="repair-hand-back-photo" label="Take photo" icon={Camera} variant="outline" onPress={() => void takePhoto()} /> : null}
            </>
          ) : null}
          {sheet === 'edit' ? (
            <>
              <AppInput label="Notes" multiline value={edit.notes} onChangeText={(notes) => setEdit((current) => ({ ...current, notes }))} />
              {canEditEstimate(role) ? (
                <AppInput label={`Estimate (${job.currency})`} keyboardType="decimal-pad" value={edit.estimate}
                  onChangeText={(estimate) => setEdit((current) => ({ ...current, estimate }))} />
              ) : null}
            </>
          ) : null}
          {sheet === 'photos' ? (
            <>
              <ChoiceChips<PhotoStage> label="Stage" options={[{ value: 'intake', label: 'Received' }, { value: 'delivery', label: 'Handed back' }]} value={stage} onChange={setStage} />
              <Text className="text-sm text-muted-foreground">{photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'} ready` : 'No photo yet'}</Text>
              {photos.length < MAX_NEW_PHOTOS ? <PrimaryButton size="compact" label="Take photo" icon={Camera} variant="outline" onPress={() => void takePhoto()} /> : null}
            </>
          ) : null}
          {sheet === 'cancel' || sheet === 'reopen' ? <AppInput label="Note (optional)" value={reason} onChangeText={setReason} /> : null}
          {sheet === 'reopen' ? (
            <ChoiceChips label="Reopen at" options={OPEN_STATUSES.map((value) => ({ value, label: STATUS_LABELS[value] }))} value={target} onChange={setTarget} />
          ) : null}
        </View>
      </BottomSheet>
    </>
  );
}
