import { useRef, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { Camera, Check } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { ChoiceChips } from '../funds/FundsParts';
import { PartialQueueError } from '../funds/funds-actions';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { DateField, FormBlock, InfoRows, PrimaryButton, displayDate } from '../kit';
import { useSession } from '../session/SessionProvider';
import { FieldProblem, FormPage, JobHeading, JobPage, QueuedPage, RepairerChoice, SupplierChoice } from './RepairForm';
import { queueHandBack } from './repair-actions';
import { DATE_LABELS, STATUS_GROUPS, amountProblem, statusForm, statusPayload, statusProblems, statusQuestions, type StatusForm } from './repair-answers';
import { useRepairers } from './repair-lists';
import { MAX_NEW_PHOTOS, STATUS_LABELS, WARRANTY_LABELS, allowedMoves, isFinal, jobLabel, type JobStatus, type ServiceJobRecord } from './repair-model';
import { useDevicePhotos } from './useDevicePhotos';

/**
 * Moves a repair on, and asks what the shop PC's own page asks: who takes a
 * workshop repair, or whether the service centre's is under warranty, with its
 * supplier or its cost.
 */
export function JobStatusScreen() {
  return <JobPage title="Update status">{(job, role) => <StatusPage key={job.id} job={job} role={role} />}</JobPage>;
}

function StatusPage({ job, role }: { job: ServiceJobRecord; role: string }) {
  const { to } = useLocalSearchParams<{ to?: string }>();
  const canPay = useSession().can('payments.create');
  // What the person saw when they chose; another status later means somebody else moved the job.
  const [seen, setSeen] = useState(job);
  const [form, setForm] = useState<StatusForm>(() => statusForm(job, to && to in STATUS_LABELS ? (to as JobStatus) : null));
  const [search, setSearch] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[] | null>(null);
  const submission = useRef<Submission | null>(null);
  const { photos, take } = useDevicePhotos(setError);
  const set = (change: Partial<StatusForm>) => setForm((current) => ({ ...current, ...change }));

  const moved = job.status !== seen.status;
  const ask = statusQuestions(job, form, role);
  const problems = statusProblems(job, form, role);
  const said = (name: keyof typeof problems) => (tried ? problems[name] : '');
  const repairers = useRepairers(ask.here);
  const title = 'Update status';
  const handBack = ask.target === 'DELIVERED_TO_CUSTOMER';

  const save = async () => {
    if (saving) return;
    setTried(true);
    setError('');
    if (moved) {
      setSeen(job);
      return setError(`Someone else changed this job. It is now ${STATUS_LABELS[job.status]}. Check the choice, then save again.`);
    }
    if (Object.values(problems).some(Boolean)) return setError('Check the marked fields.');
    setSaving(true);
    try {
      const payload = statusPayload(job, form, role);
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, { payload, photos: handBack ? photos : [] }, randomUUID);
      const rows = await queueHandBack(submission.current.key, payload, jobLabel(job), handBack ? photos : []);
      setQueued(rows.map((row) => row.id));
    } catch (failure) {
      if (failure instanceof PartialQueueError) setQueued(failure.rows.map((row) => row.id));
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (queued) return <QueuedPage title={title} rows={queued} error={error} />;
  if (isFinal(job.status))
    return (
      <FormPage title={title} error="" action={<Text className="flex-1 text-center text-sm text-muted-foreground">Nothing to change here</Text>}>
        <JobHeading job={job} />
        <FormBlock title={`This repair is closed (${STATUS_LABELS[job.status]}).`}
          hint={role === 'ADMIN' ? 'Use Reopen on the repair before giving it a new status.' : 'An admin can reopen it.'}><View /></FormBlock>
      </FormPage>
    );

  const options = allowedMoves(job.status, role);
  const repairer = repairers.data?.find((admin) => admin.id === form.repairerId)?.fullName ?? (form.repairerId === job.repairBy?.id ? job.repairBy?.fullName : undefined);
  const cost = form.cost.trim().replace(/,/g, '');
  const credit = form.credit.trim().replace(/,/g, '');
  const summary: [string, string | undefined][] = [
    ['Now', STATUS_LABELS[job.status]],
    ['After saving', ask.target ? STATUS_LABELS[ask.target] : 'Not chosen yet'],
    ...(ask.here ? [['Repaired by', repairer ?? 'Not chosen yet'] as [string, string]] : []),
    ...(ask.outside ? [['Warranty', WARRANTY_LABELS[form.warranty]], ['Company', form.supplier?.name ?? (form.otherName.trim() || 'Not chosen yet')]] as [string, string][] : []),
    ...(ask.covered ? [['Cost to the customer', job.estimatedPrice
      ? `Under warranty. The estimate of ${formatMoney(job.estimatedPrice, job.currency)} stays on the job until an admin clears it in Edit.` : 'Free (warranty)'] as [string, string]] : []),
    ...(ask.paid ? [['Cost to the customer', cost && !amountProblem(cost) ? formatMoney(cost, job.currency) : 'Not known yet'] as [string, string]] : []),
    ...(ask.returning ? [['Company', ask.crediting ? form.supplier?.name ?? 'Not chosen yet' : job.supplier?.name],
      ['Debit note', ask.crediting ? (credit && !problems.credit ? `${formatMoney(credit, 'USD')} off what the shop owes` : 'Not entered yet') : `${formatMoney(job.returnNote!.amount, job.returnNote!.currency)}, already in the supplier's account`]] as [string, string][] : []),
    ...(ask.date ? [[DATE_LABELS[ask.date], displayDate(form.date)] as [string, string]] : []),
  ];

  return (
    <FormPage title={title} error={error}
      action={<PrimaryButton testID="repair-status-save" label="Save status" icon={Check} loading={saving} onPress={() => void save()} />}>
      <JobHeading job={job} />
      <FormBlock title="New status">
        {STATUS_GROUPS.map(({ title: group, statuses }) => {
          const offered = statuses.filter((value) => options.includes(value));
          return offered.length ? (
            <ChoiceChips<JobStatus> key={group} label={group} options={offered.map((value) => ({ value, label: STATUS_LABELS[value] }))} value={ask.target} onChange={(target) => set({ target })} />
          ) : null;
        })}
        <FieldProblem message={said('target')} />
      </FormBlock>

      {ask.here ? (
        <FormBlock title="Repair in our workshop">
          <RepairerChoice label="Which admin takes the repair?" value={form.repairerId} current={job.repairBy} onChange={(repairerId) => set({ repairerId })} />
          <FieldProblem message={said('repairer')} />
        </FormBlock>
      ) : null}

      {ask.outside ? (
        <FormBlock title="Is it under warranty?">
          {ask.warrantyFixed ? (
            <Text className="text-sm text-foreground">{WARRANTY_LABELS[form.warranty]}. Only an admin can change this.</Text>
          ) : (
            <ChoiceChips label="Warranty" options={[{ value: 'UNDER_WARRANTY', label: 'Yes, the supplier covers it' }, { value: 'NO_WARRANTY', label: 'No, it is a paid repair' }]}
              value={form.warranty === 'UNKNOWN' ? null : form.warranty} onChange={(warranty) => set({ warranty: warranty as StatusForm['warranty'] })} />
          )}
          <FieldProblem message={said('warranty')} />
          {ask.paid ? (
            <AppInput label={`How much will it cost the customer? (${job.currency})`} testID="repair-cost" keyboardType="decimal-pad" placeholder="0.00" editable={!ask.costFixed}
              value={form.cost} onChangeText={(value) => set({ cost: value })} error={said('cost') || null}
              hint={ask.costFixed ? 'Only an admin can change the estimate already given.' : 'Leave it empty if the price is not known yet.'} />
          ) : null}
        </FormBlock>
      ) : null}
      {ask.covered || ask.paid ? (
        <SupplierChoice job={job} required={ask.covered} chosen={form.supplier} onChoose={(supplier) => set(supplier ? { supplier, otherName: '' } : { supplier })}
          otherName={form.otherName} onOtherName={(otherName) => set({ otherName })} search={search} onSearch={setSearch} error={said('supplier')} />
      ) : null}

      {ask.crediting ? (
        <>
          <SupplierChoice job={job} title="Which supplier is it returned to?" required chosen={form.supplier} onChoose={(supplier) => set({ supplier })}
            search={search} onSearch={setSearch} error={said('supplier')} />
          <FormBlock title="Debit note" hint="The amount the company takes off what the shop owes it. It shows in the supplier's account. The repair stays open until the customer is settled.">
            <AppInput label="Amount (USD)" testID="repair-credit" keyboardType="decimal-pad" placeholder="0.00" value={form.credit} onChangeText={(value) => set({ credit: value })} error={said('credit') || null} />
          </FormBlock>
        </>
      ) : null}

      {ask.date ? (
        <FormBlock title={DATE_LABELS[ask.date]}>
          <View className="flex-row"><DateField testID="repair-date" label="Date" value={form.date} onChange={(date) => set({ date })} /></View>
          <FieldProblem message={problems.date} />
        </FormBlock>
      ) : null}
      {handBack ? (
        <FormBlock title="Photos of the returned device (optional)" hint={canPay ? 'Take any money with New receipt on the repair.' : undefined}>
          <Text className="text-sm text-muted-foreground">{photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'} ready` : 'No photo yet'}</Text>
          {photos.length < MAX_NEW_PHOTOS ? <PrimaryButton size="compact" testID="repair-hand-back-photo" label="Take photo" icon={Camera} variant="outline" onPress={() => void take()} /> : null}
        </FormBlock>
      ) : null}
      <InfoRows rows={summary} />
    </FormPage>
  );
}
