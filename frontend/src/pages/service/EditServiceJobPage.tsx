import React, { FormEvent, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Card } from '../../components/ui/Card';
import { DetailHeader } from '../../components/ui/Detail';
import { FormField } from '../../components/ui/FormField';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { branchIdOf, useRecordBranch } from '../../features/branches/scope/branch-ui';
import { useRepairers, useServiceJob, useUpdateServiceJob } from '../../features/service/hooks/useServiceJobs';
import { resolveProductDisplay, type ServiceJob, type UpdateServiceJobInput } from '../../features/service/types/service.types';
import { ROUTING_LABELS, WARRANTY_LABELS } from '../../features/service/utils/service-labels';
import { FIELD_LABELS, fieldValue, MONEY, quantityProblem, refusalOrError, sameMoney, todayIso } from '../../features/service/utils/service-text';
import { ChangedMeanwhile, clashingFields, LeaveDialog, mergeUntouched } from '../../features/pricing-card/components/config-parts';
import { FormActions, FormLayout, ReadProblem, SaveError, Summary } from '../../features/treasury/extras-page';
import { useAuth } from '../../hooks/useAuth';
import { businessLabels, englishLabel } from '../../shared/labels/business-labels';

const ADMIN_FIELDS = [
  'issueDescription', 'quantity', 'serialNumber', 'accessoriesReceived', 'requestedPartName', 'notes', 'estimatedPrice', 'finalPrice',
  'routingDecision', 'repairById', 'companyName', 'warrantyStatus', 'warrantyProvider', 'warrantyExpiresAt',
  'sentToCompanyDate', 'receivedFromCompanyDate', 'returnedToCustomerDate',
] as const;
/** Staff may correct only these; the server refuses the rest from them. */
const STAFF_FIELDS = ['quantity', 'serialNumber', 'accessoriesReceived', 'requestedPartName', 'notes'] as const;
type Field = (typeof ADMIN_FIELDS)[number];
const LIMITS: Partial<Record<Field, number>> = { serialNumber: 120, accessoriesReceived: 1000, requestedPartName: 200, companyName: 200, warrantyProvider: 200 };
type Words = Record<Field, string>;
/** Prices as the server writes them, so 25.5 typed here is not a change when it comes back as 25.50. */
const likeServer = (words: Words): Words => ({ ...words, estimatedPrice: sameMoney(words.estimatedPrice), finalPrice: sameMoney(words.finalPrice) });
const wordsOf = (job: ServiceJob) => Object.fromEntries(ADMIN_FIELDS.map((field) => [field, String(job[field] ?? '')])) as Words;

export const EditServiceJobPage: React.FC = () => {
  const { id = '' } = useParams();
  const location = useLocation();
  const query = useServiceJob(id);
  useRecordBranch(branchIdOf(query.data));
  const back = { to: `/service/${id}`, label: 'Back to the repair' };
  const header = <DetailHeader backTo={back.to} backLabel={back.label} title="Edit service job" />;
  if (query.isLoading) return <div className="space-y-4">{header}<p role="status" className="p-8 text-center text-sm text-slate-500">Loading service job...</p></div>;
  if (!query.data) {
    return <div className="space-y-4">{header}<ReadProblem englishOnly error={query.error} retry={() => void query.refetch()} back={{ to: '/service', label: 'Back to repairs' }} goneText="This repair was not found" /></div>;
  }
  const state = location.state as { from?: string; detail?: boolean } | null;
  return <EditForm key={query.data.id} job={query.data} reread={query.refetch} from={state?.from ?? ''} fromDetail={Boolean(state?.detail)} />;
};

function EditForm({ job, reread, from, fromDetail }: {
  job: ServiceJob; reread: () => Promise<{ data?: ServiceJob; isError: boolean; error: unknown }>; from: string; fromDetail: boolean;
}) {
  const navigate = useNavigate();
  const isAdmin = useAuth().user?.role === 'ADMIN';
  const update = useUpdateServiceJob(job.id);
  const once = useSingleSubmit();
  const [base, setBase] = useState(() => wordsOf(job));
  const [typed, setForm] = useState(base);
  const form = likeServer(typed);
  const repairers = useRepairers(isAdmin);
  const [clash, setClash] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const set = (field: Field, value: string) => setForm((current) => ({ ...current, [field]: value }));

  const editable: readonly Field[] = isAdmin ? ADMIN_FIELDS : STAFF_FIELDS;
  const changed = editable.filter((field) => form[field].trim() !== base[field].trim());
  const leave = useLeaveWarning(!done && changed.length > 0);

  const issue = form.issueDescription.trim();
  const money = (value: string) => (value.trim() && !MONEY.test(value.trim()) ? 'Enter an amount such as 25 or 25.50' : '');
  const inOrder = (field: 'sentToCompanyDate' | 'receivedFromCompanyDate' | 'returnedToCustomerDate', before: string[]) => {
    const value = form[field];
    if (!value) return '';
    if (value > todayIso()) return 'The date cannot be in the future';
    const earliest = before.filter(Boolean).sort().pop();
    return earliest && value < earliest ? `The date cannot be before ${fieldValue('serviceCreatedDate', earliest)}` : '';
  };
  const problems: Partial<Record<Field, string>> = {
    quantity: quantityProblem(form.quantity),
    requestedPartName: job.requestType === 'PART_REPLACEMENT' && !form.requestedPartName.trim() ? 'Enter the part that is needed' : '',
    ...(isAdmin ? {
      issueDescription: issue.length < 3 ? 'Describe the problem (at least 3 letters)' : issue.length > 2000 ? 'Keep the problem under 2000 letters' : '',
      estimatedPrice: money(form.estimatedPrice),
      finalPrice: money(form.finalPrice),
      companyName: form.routingDecision === 'COMPANY' && !form.companyName.trim() ? 'Enter the service centre' : '',
      sentToCompanyDate: inOrder('sentToCompanyDate', [job.serviceCreatedDate]),
      receivedFromCompanyDate: inOrder('receivedFromCompanyDate', [job.serviceCreatedDate, form.sentToCompanyDate]),
      returnedToCustomerDate: inOrder('returnedToCustomerDate', [job.serviceCreatedDate, form.sentToCompanyDate, form.receivedFromCompanyDate]),
    } : {}),
  };
  const wrong = Object.values(problems).some(Boolean);

  // One press of Back leaves the edit page behind: the job page is not stacked twice.
  const leavePage = () => {
    setDone(true);
    if (fromDetail) navigate(-1);
    else navigate(`/service/${job.id}`, { replace: true, state: { from } });
  };

  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    if (!changed.length || wrong) return;
    setSaving(true); setError(null); setClash(null);
    try {
      const latest = await reread();
      if (latest.isError || !latest.data) { setError('Could not check the job for newer changes, so nothing was sent. Check the connection and save again.'); return; }
      const fresh = wordsOf(latest.data);
      const clashes = clashingFields(form, base, fresh).filter((field) => editable.includes(field));
      if (clashes.length) {
        // Only a field both people changed is replaced; everything else typed here stays.
        setForm({ ...mergeUntouched(form, base, fresh), ...Object.fromEntries(clashes.map((field) => [field, fresh[field]])) });
        setBase(fresh);
        setClash(clashes.map((field) => FIELD_LABELS[field]).join(', '));
        return;
      }
      // Already what was typed: an earlier try got through.
      if (changed.every((field) => fresh[field].trim() === form[field].trim())) { toast.success('Service job updated'); leavePage(); return; }
      const input = Object.fromEntries(changed.map((field) => [field, field === 'quantity' ? Number(form.quantity) : form[field].trim() === '' ? null : form[field]])) as UpdateServiceJobInput;
      await update.mutateAsync(input);
      toast.success('Service job updated');
      leavePage();
    } catch (failure) {
      setError(refusalOrError(failure));
    } finally { setSaving(false); }
  });

  const product = resolveProductDisplay(job);
  const text = (field: Field, label: string, type = 'text') => (
    <FormField label={label} error={problems[field] || null}>
      {(wiring) => <Input {...wiring} type={type} userText={type === 'text'} dir={type === 'text' ? 'auto' : undefined} value={typed[field]} maxLength={LIMITS[field]} onChange={(event) => set(field, event.target.value)} />}
    </FormField>
  );
  // The name of whoever has the repair stays readable even if they are no longer an admin.
  const admins = [...(repairers.data ?? []), ...(job.repairBy && !repairers.data?.some((admin) => admin.id === job.repairBy!.id) ? [job.repairBy] : [])];
  const shown = (field: Field, value: string) => (field === 'repairById' ? admins.find((admin) => admin.id === value)?.fullName ?? '—' : fieldValue(field, value));
  const short = (value: string) => (value.length > 40 ? `${value.slice(0, 40)}…` : value);

  return (
    <div className="space-y-4">
      <DetailHeader backTo={`/service/${job.id}`} backLabel="Back to the repair" title={`Edit ${job.jobNumber}`} subtitle={<span className="user-text" dir="auto">{product.name}</span>} />
      <form onSubmit={submit} noValidate>
        <FormLayout summary={(
          <>
            <Summary title="Changes to save" rows={changed.map((field) => [
              FIELD_LABELS[field],
              <span key={field}><bdi dir="auto">{short(shown(field, base[field]))}</bdi> → <bdi dir="auto">{short(shown(field, form[field]))}</bdi></span>,
            ])} />
            {!changed.length && <p className="text-sm text-slate-500">Nothing changed yet.</p>}
            <ChangedMeanwhile what={clash} />
            <SaveError error={error} failed="The changes were not saved" lostTitle="It may have been saved" lostText="No answer from the server. Press Save again: the job is read first, so nothing is saved twice." />
            {wrong && <p role="alert" className="text-sm font-semibold text-red-700">Check the marked fields.</p>}
            <FormActions to={`/service/${job.id}`} state={{ from }} saving={saving} disabled={!changed.length || wrong} label="Save changes" cancelLabel="Cancel" />
          </>
        )}>
          <Card dense>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Reported problem" wide error={problems.issueDescription || null}>
                {(wiring) => <Textarea {...wiring} dir="auto" disabled={!isAdmin} value={form.issueDescription} onChange={(event) => set('issueDescription', event.target.value)} />}
              </FormField>
              {text('quantity', 'Quantity', 'number')}
              {text('serialNumber', 'Serial number')}
              {text('accessoriesReceived', 'Accessories received')}
              {text('requestedPartName', englishLabel(businessLabels.service.requestedPart))}
              <FormField label="Note (optional)" wide>
                {(wiring) => <Textarea {...wiring} dir="auto" maxLength={2000} value={form.notes} onChange={(event) => set('notes', event.target.value)} />}
              </FormField>
            </div>
            {!isAdmin && <p className="mt-3 text-xs text-slate-500">Prices, warranty, dates and the repair route are changed by an administrator.</p>}
          </Card>
          {isAdmin && (
            <Card dense>
              <div className="grid gap-4 sm:grid-cols-2">
                {text('estimatedPrice', 'Estimate')}
                {text('finalPrice', 'Final charge')}
                <FormField label="Repair route">
                  {(wiring) => <Select {...wiring} value={form.routingDecision} onChange={(event) => set('routingDecision', event.target.value)}>
                    <option value="">Not decided yet</option>
                    {Object.entries(ROUTING_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select>}
                </FormField>
                <FormField label="Taken by" hint={repairers.isError ? 'The admins could not be loaded. Reload the page to change this.' : undefined}>
                  {(wiring) => <Select {...wiring} value={form.repairById} onChange={(event) => set('repairById', event.target.value)}>
                    <option value="">Nobody yet</option>
                    {admins.map((admin) => <option key={admin.id} value={admin.id}>{admin.fullName}</option>)}
                  </Select>}
                </FormField>
                {text('companyName', 'Service centre')}
                <FormField label="Warranty">
                  {(wiring) => <Select {...wiring} value={form.warrantyStatus} onChange={(event) => set('warrantyStatus', event.target.value)}>
                    {Object.entries(WARRANTY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </Select>}
                </FormField>
                {text('warrantyProvider', 'Warranty provider')}
                {text('warrantyExpiresAt', 'Warranty expiry', 'date')}
                {text('sentToCompanyDate', 'Sent to service centre', 'date')}
                {text('receivedFromCompanyDate', 'Back from service centre', 'date')}
                {text('returnedToCustomerDate', 'Returned to customer', 'date')}
              </div>
            </Card>
          )}
        </FormLayout>
      </form>
      <LeaveDialog leave={leave} />
    </div>
  );
}
