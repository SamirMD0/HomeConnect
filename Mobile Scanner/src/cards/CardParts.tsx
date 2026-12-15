import { useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { Pencil, Printer, Tag } from 'lucide-react-native';
import { View } from 'react-native';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { useSession } from '../session/SessionProvider';
import { EntityRow, PlainRows, PrimaryButton, RowGroup, StatusPill } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { QuantityStepper } from '../stock/QuantityStepper';
import { InlineError } from '../kit';
import { queuePrintRequest } from './card-actions';
import { KINDS, MAX_COPIES, cardSummary, clampCopies, jobDetail, jobPill, printRequestPayload, waitingCount, type CardStatusRecord, type PrintJobRecord, type PrintKind } from './card-model';
import { useCards } from './useCards';

/** A print request on the "My print requests" list. */
export function JobRow({ job }: { job: PrintJobRecord }) {
  const names = job.items.slice(0, 3).map((item) => item.name).join(', ') + (job.items.length > 3 ? ` +${job.items.length - 3}` : '');
  return (
    <EntityRow testID={`print-job-${job.id}`} icon={Printer}
      name={`${job.kind === 'PRICING_CARD' ? 'Price cards' : 'Labels'} · ${job.items.length} ${job.items.length === 1 ? 'product' : 'products'}${job.copies > 1 ? ` × ${job.copies}` : ''}`}
      meta={[names, jobDetail(job)].join(' · ')} pill={jobPill(job)} />
  );
}

/** Home entry: my print requests, and how many cards are out of date, from the phone's copy. */
export function PrintRequestsTile() {
  const router = useRouter();
  const cards = useCards();
  if (!cards.enabled) return null;
  const data = cards.data;
  const meta = data
    ? [waitingCount(data.jobs) ? `${waitingCount(data.jobs)} waiting at the shop` : null, data.needs.length ? `${data.needs.length} need a new card` : null].filter(Boolean).join(' · ') || 'Nothing waiting'
    : 'Waiting for the shop PC';
  return (
    <RowGroup>
      <EntityRow testID="home-print-requests" icon={Tag} name="Price cards and labels" meta={meta}
        pill={data?.needs.length ? { label: String(data.needs.length), tone: 'warning' } : undefined}
        onPress={() => router.push('/(tabs)/home/print-requests')} />
    </RowGroup>
  );
}

/**
 * The price card block of a product: what the PC says about the card, and "Print at shop". The PC decides the
 * status; this only shows it. Price changes go through the product's Edit screen (administrators).
 */
export function PriceCardBlock({ productId, productName, status }: { productId: string; productName: string; status: CardStatusRecord | null | undefined }) {
  const summary = cardSummary(status);
  const router = useRouter();
  // Changing the price is for administrators, as on the PC; the shop PC checks again.
  const admin = useSession().cloudPairing?.role === 'ADMIN';
  const [kind, setKind] = useState<PrintKind>('PRICING_CARD');
  const [copies, setCopies] = useState(1);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string | null>(null);
  const submission = useRef<Submission | null>(null);
  const send = async () => {
    if (saving) return;
    setError('');
    let payload;
    try { payload = printRequestPayload({ kind, productIds: [productId], copies }); } catch (failure) { setError((failure as Error).message); return; }
    if (kind === 'PRICING_CARD' && !summary.canPrintCard) { setError('This product has no card template. Print a label, or ask an admin to set one on the shop PC.'); return; }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, payload, randomUUID);
      setQueued((await queuePrintRequest(submission.current.key, payload)).id);
    } catch (failure) { setError((failure as Error).message); } finally { setSaving(false); }
  };
  return (
    <View className="gap-3 rounded-3xl border border-border bg-card p-4" testID="price-card-block">
      <View className="flex-row items-center justify-between">
        <Text className="font-sans-semibold text-sm text-muted-foreground">Price card</Text>
        <StatusPill label={summary.label} tone={summary.tone} />
      </View>
      {summary.rows.length ? <PlainRows rows={summary.rows} /> : null}
      {summary.needsNewCard ? <Text className="text-[13px] text-muted-foreground">The price changed after the last card was printed.</Text> : null}
      {queued ? <OutboxStatus id={queued} /> : (
        <>
          <ChoiceChips label="Print" options={KINDS} value={kind} onChange={setKind} />
          <QuantityStepper size="compact" min={1} label={`Copies, ${productName}`} value={copies} onChange={(value) => setCopies(Math.min(MAX_COPIES, clampCopies(value)))} />
          {error ? <InlineError message={error} /> : null}
          <PrimaryButton testID="print-at-shop" label="Print at shop" icon={Printer} loading={saving} onPress={() => void send()} />
          {admin ? <PrimaryButton testID="card-change-price" label="Change price" icon={Pencil} variant="outline"
            onPress={() => router.push({ pathname: '/(tabs)/stock/product-edit/[id]', params: { id: productId } })} /> : null}
          <Text className="text-xs text-muted-foreground">The request goes to the shop PC. Someone there prints it.</Text>
        </>
      )}
    </View>
  );
}
