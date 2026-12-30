import { useRef, useState } from 'react';
import { View } from 'react-native';
import { Check } from 'lucide-react-native';
import { AppInput } from '../components/AppInput';
import { Text } from '../components/ui/text';
import { ChoiceChips } from '../funds/FundsParts';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { DateField, FormBlock, PrimaryButton } from '../kit';
import { FieldProblem, FormPage, JobHeading, JobPage, QueuedPage, RepairerChoice } from './RepairForm';
import { queueJobUpdate } from './repair-actions';
import { EDIT_LABELS, ROUTING_LABELS, editForm, editProblems, editedFields, updatePayload, type EditField } from './repair-answers';
import { WARRANTY_LABELS, type ServiceJobRecord } from './repair-model';

/** Corrects a repair: the same fields, for the same people, as the shop PC's edit page. */
export function JobEditScreen() {
  return <JobPage title="Edit repair">{(job, role) => <EditPage key={job.id} job={job} role={role} />}</JobPage>;
}

const labels = (words: Record<string, string>) => Object.entries(words).map(([value, label]) => ({ value, label }));

function EditPage({ job, role }: { job: ServiceJobRecord; role: string }) {
  // What the page opened with: the shop PC refuses a field somebody changed since.
  const [base] = useState(() => editForm(job));
  const [form, setForm] = useState(base);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[] | null>(null);
  const submission = useRef<Submission | null>(null);
  const set = (field: EditField) => (value: string) => setForm((current) => ({ ...current, [field]: value }));
  const isAdmin = role === 'ADMIN';
  const changed = editedFields(base, form, role);
  const problems = editProblems(job, form, role);
  const title = `Edit ${job.jobNumber}`;

  const save = async () => {
    if (saving) return;
    setError('');
    setSaving(true);
    try {
      const payload = updatePayload(job, base, form, role);
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, payload, randomUUID);
      setQueued([(await queueJobUpdate(submission.current.key, payload, `${job.jobNumber} · ${job.customer.name}`)).id]);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };
  if (queued) return <QueuedPage title={title} rows={queued} error={error} />;

  const text = (field: EditField, props: Partial<React.ComponentProps<typeof AppInput>> = {}) => (
    <AppInput label={EDIT_LABELS[field]} testID={`repair-edit-${field}`} value={form[field]} onChangeText={set(field)} error={problems[field] ?? null} {...props} />
  );
  const date = (field: EditField, quick: 'past' | 'future' = 'past') => (
    <View className="gap-1">
      <DateField label={EDIT_LABELS[field]} optional quick={quick} value={form[field]} onChange={set(field)} />
      <FieldProblem message={problems[field]} />
    </View>
  );
  return (
    <FormPage title={title} error={error}
      action={<PrimaryButton testID="repair-edit-save" label="Save changes" icon={Check} loading={saving} disabled={!changed.length || Object.keys(problems).length > 0} onPress={() => void save()} />}>
      <JobHeading job={job} />
      <FormBlock title="Product and problem">
        {isAdmin ? text('issueDescription', { multiline: true }) : (
          <Text className="text-sm text-foreground" style={{ writingDirection: 'auto' }}>{job.issueDescription}</Text>
        )}
        {text('quantity', { keyboardType: 'number-pad', maxLength: 3 })}
        {text('serialNumber', { autoCapitalize: 'characters' })}
        {text('accessoriesReceived')}
        {text('requestedPartName')}
        {text('notes', { multiline: true })}
      </FormBlock>
      {isAdmin ? (
        <>
          <FormBlock title="Price">
            {text('estimatedPrice', { keyboardType: 'decimal-pad', label: `${EDIT_LABELS.estimatedPrice} (${job.currency})` })}
            {text('finalPrice', { keyboardType: 'decimal-pad', label: `${EDIT_LABELS.finalPrice} (${job.currency})` })}
          </FormBlock>
          <FormBlock title="Repair route and warranty">
            <ChoiceChips label={EDIT_LABELS.routingDecision} options={[{ value: '', label: 'Not decided yet' }, ...labels(ROUTING_LABELS)]} value={form.routingDecision} onChange={set('routingDecision')} />
            <RepairerChoice label={EDIT_LABELS.repairById} none="Nobody yet" value={form.repairById} current={job.repairBy} onChange={set('repairById')} />
            {text('companyName')}
            <ChoiceChips label={EDIT_LABELS.warrantyStatus} options={labels(WARRANTY_LABELS)} value={form.warrantyStatus} onChange={set('warrantyStatus')} />
            {text('warrantyProvider')}
            {date('warrantyExpiresAt', 'future')}
          </FormBlock>
          <FormBlock title="Dates">
            {date('sentToCompanyDate')}
            {date('receivedFromCompanyDate')}
            {date('returnedToCustomerDate')}
          </FormBlock>
        </>
      ) : (
        <Text className="text-xs text-muted-foreground">Prices, warranty, dates and the repair route are changed by an administrator.</Text>
      )}
      <Text className="text-sm text-muted-foreground">
        {changed.length ? `Changed: ${changed.map((field) => EDIT_LABELS[field].replace(' (optional)', '')).join(', ')}` : 'Nothing changed yet.'}
      </Text>
    </FormPage>
  );
}
