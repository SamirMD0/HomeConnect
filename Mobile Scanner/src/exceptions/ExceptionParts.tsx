import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ban, Check, PackageX } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { BottomSheet, EntityRow, InlineError, PrimaryButton, RowGroup, displayDate } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { QuantityStepper } from '../stock/QuantityStepper';
import { queueReport } from './exception-actions';
import { KIND_LABEL, exceptionCounts, exceptionPill, heldForProduct, reportPayload, type ExceptionKind, type ExceptionRecord } from './exception-model';
import { useExceptions } from './useExceptions';
import { PlaceField } from '../stock/PlaceField';
import { takeProblem, usePlaces } from '../stock/places';

export function ExceptionRow({ row, onPress }: { row: ExceptionRecord; onPress: () => void }) {
  const pill = exceptionPill(row);
  return (
    <EntityRow
      testID={`exception-${row.id}`}
      icon={row.kind === 'MISSING' ? PackageX : Ban}
      name={row.name}
      meta={[`${row.quantity} ${row.quantity === 1 ? 'unit' : 'units'}`, row.reason, displayDate(row.reportedAt), row.open ? `${row.ageDays} d` : null].filter(Boolean).join(' · ')}
      pill={pill}
      onPress={onPress}
    />
  );
}

/** Stock tab entry: open Missing (red once any is past seven days) and Not sellable entries. */
export function ExceptionsTile() {
  const router = useRouter();
  const query = useExceptions();
  if (!query.enabled) return null;
  const counts = exceptionCounts(query.data ?? []);
  const meta = query.data
    ? [counts.missing ? `${counts.missing} missing` : null, counts.overdue ? `${counts.overdue} over 7 days` : null, counts.notSellable ? `${counts.notSellable} not sellable` : null]
      .filter(Boolean).join(' · ') || 'Nothing set aside'
    : 'Not synced yet';
  return (
    <RowGroup>
      <EntityRow testID="stock-exceptions" icon={PackageX} name="Stock exceptions" meta={meta}
        pill={counts.missing ? { label: `${counts.missing}`, tone: 'danger' } : undefined}
        onPress={() => router.push('/(tabs)/stock/exceptions')} />
    </RowGroup>
  );
}

/**
 * Product screen block (cloud phones): report units as Missing or Not sellable,
 * and see units this branch already holds aside. Shows Sent at once.
 */
export function ProductExceptionBlock({ productId, productName, sellable }: { productId: string; productName: string; sellable: number | null }) {
  const router = useRouter();
  const query = useExceptions();
  const [kind, setKind] = useState<ExceptionKind | null>(null);
  const [queued, setQueued] = useState<string[]>([]);
  if (!query.enabled) return null;
  const held = heldForProduct(query.data ?? [], productId);
  const available = sellable ?? 0;
  return (
    <View className="gap-3">
      <View className="flex-row gap-2">
        <View className="flex-1">
          <PrimaryButton testID="report-missing" label="Report missing" icon={PackageX} tone="danger" variant="outline" disabled={available < 1} onPress={() => setKind('MISSING')} />
        </View>
        <View className="flex-1">
          <PrimaryButton testID="report-not-sellable" label="Not sellable" icon={Ban} variant="outline" disabled={available < 1} onPress={() => setKind('NOT_SELLABLE')} />
        </View>
      </View>
      {queued.map((id) => <OutboxStatus key={id} id={id} />)}
      {held.missing || held.notSellable ? (
        <RowGroup>
          <EntityRow testID="product-held" icon={PackageX} name="Held aside here"
            meta={[held.missing ? `${held.missing} missing` : null, held.notSellable ? `${held.notSellable} not sellable` : null].filter(Boolean).join(' · ')}
            pill={held.missing ? { label: 'Missing', tone: 'danger' } : undefined}
            onPress={() => router.push('/(tabs)/stock/exceptions')} />
        </RowGroup>
      ) : null}
      <ReportSheet kind={kind} productId={productId} productName={productName} available={available} branchId={query.branchId}
        onClose={() => setKind(null)} onQueued={(id) => { setQueued((rows) => [...rows, id]); setKind(null); }} />
    </View>
  );
}

function ReportSheet({ kind, productId, productName, available, branchId, onClose, onQueued }: {
  kind: ExceptionKind | null; productId: string; productName: string; available: number; branchId: string;
  onClose: () => void; onQueued: (id: string) => void;
}) {
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<'WAITING_REPAIR' | 'SENT_TO_SUPPLIER'>('WAITING_REPAIR');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submission = useRef<Submission | null>(null);
  const places = usePlaces(kind ? productId : null, branchId);
  const [chosen, setChosen] = useState({ branchId, warehouseId: '' });
  const warehouseId = chosen.branchId === branchId ? chosen.warehouseId : '';
  const placeProblem = kind ? takeProblem(places, warehouseId, quantity) : '';
  const close = () => { setError(''); onClose(); };
  const save = async () => {
    if (saving || !kind || placeProblem) return;
    setError('');
    let payload;
    try {
      payload = reportPayload({ productId, kind, quantity, available, reason, notes, status, warehouseId });
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, payload, randomUUID);
      const row = await queueReport(submission.current.key, payload, productName, branchId);
      submission.current = null;
      setQuantity(1); setReason(''); setNotes(''); setChosen({ branchId, warehouseId: '' });
      onQueued(row.id);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const missing = kind === 'MISSING';
  return (
    <BottomSheet title={kind ? KIND_LABEL[kind] : ''} visible={Boolean(kind)} onClose={close}>
      <View className="gap-3">
        <Text className="text-sm text-muted-foreground" style={{ writingDirection: 'auto', textAlign: 'left' }}>
          {missing
            ? `${productName}: these units leave sellable stock now. An admin checks and closes the entry.`
            : `${productName}: these units leave sellable stock until they are back in stock or written off.`}
        </Text>
        <View className="flex-row items-center justify-between gap-3">
          <Text className="font-sans-semibold text-sm">{`Units · ${available} sellable here`}</Text>
          <QuantityStepper size="compact" min={1} label="Units" value={quantity} onChange={(value) => setQuantity(Math.max(1, Math.min(value, Math.max(available, 1))))} />
        </View>
        <PlaceField places={places} value={warehouseId} label="Taken from" onChange={(next) => setChosen({ branchId, warehouseId: next })} />
        {placeProblem && places.status === 'ready' ? <Text accessibilityRole="alert" className="text-sm text-destructive">{placeProblem}</Text> : null}
        {!missing ? (
          <ChoiceChips label="Status" value={status} onChange={setStatus}
            options={[{ value: 'WAITING_REPAIR', label: 'Waiting for repair' }, { value: 'SENT_TO_SUPPLIER', label: 'Sent to supplier' }]} />
        ) : null}
        <AppInput label="Reason" required testID="exception-reason" value={reason} onChangeText={setReason} maxLength={1000} />
        <AppInput label="Notes" testID="exception-notes" value={notes} onChangeText={setNotes} maxLength={2000} />
        {error ? <InlineError message={error} /> : null}
        <PrimaryButton testID="exception-report" label={missing ? 'Report missing' : 'Mark not sellable'} icon={Check} tone={missing ? 'danger' : 'brand'} loading={saving} disabled={Boolean(placeProblem)} onPress={() => void save()} />
      </View>
    </BottomSheet>
  );
}
