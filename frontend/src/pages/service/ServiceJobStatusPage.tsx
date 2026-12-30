import React, { FormEvent, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { DetailHeader } from '../../components/ui/Detail';
import { FormField } from '../../components/ui/FormField';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useAuth } from '../../hooks/useAuth';
import { branchIdOf, useRecordBranch } from '../../features/branches/scope/branch-ui';
import { formatBusinessDate, formatMoney } from '../../features/customer-financial/utils/financial-format';
import { LeaveDialog } from '../../features/pricing-card/components/config-parts';
import { useChangeServiceStatus, useJobSuppliers, useRepairers, useServiceJob } from '../../features/service/hooks/useServiceJobs';
import { ServiceJobStatusChip } from '../../features/service/components/ServiceJobStatusChip';
import { resolveProductDisplay, type JobSupplier, type ServiceJob, type ServiceJobStatus, type WarrantyStatus } from '../../features/service/types/service.types';
import { STATUS_LABELS, WARRANTY_LABELS } from '../../features/service/utils/service-labels';
import { atServiceCentre, DATE_FIELD_LABELS, dateFieldFor, dateProblem, FINAL_SERVICE_STATUSES, statusMoveOptions } from '../../features/service/utils/service-status';
import { MONEY, refusalOrError, todayIso } from '../../features/service/utils/service-text';
import { answerLost, FormActions, FormLayout, ReadProblem, SaveError, Summary } from '../../features/treasury/extras-page';

const ALL = Object.keys(STATUS_LABELS) as ServiceJobStatus[];
const GROUPS: { title: string; statuses: ServiceJobStatus[] }[] = [
  { title: 'Before the repair', statuses: ['RECEIVED', 'INSPECTION_PENDING'] },
  { title: 'Who repairs it', statuses: ['IN_WORKSHOP_REPAIR', 'SENT_TO_COMPANY', 'COMPANY_HOME_MAINTENANCE'] },
  { title: 'Waiting', statuses: ['WAITING_FOR_PART', 'WAITING_CUSTOMER_APPROVAL'] },
  { title: 'Back to the company', statuses: ['RETURNED_TO_COMPANY'] },
  { title: 'Finished', statuses: ['READY_FOR_PICKUP', 'DELIVERED_TO_CUSTOMER', 'PRODUCT_EXCHANGE', 'NOT_REPAIRABLE'] },
];

/** Moves a repair on, and asks what that move needs to know: `/service/:id/status`. */
export const ServiceJobStatusPage: React.FC = () => {
  const { id = '' } = useParams();
  const location = useLocation();
  const query = useServiceJob(id);
  useRecordBranch(branchIdOf(query.data));
  const state = location.state as { from?: string; detail?: boolean } | null;
  if (query.isLoading || !query.data) {
    return (
      <div className="space-y-4">
        <DetailHeader backTo={`/service/${id}`} backLabel="Back to the repair" title="Update status" />
        {query.isLoading ? <p role="status" className="p-8 text-center text-sm text-slate-500">Loading service job...</p>
          : <ReadProblem englishOnly error={query.error} retry={() => void query.refetch()} back={{ to: '/service', label: 'Back to repairs' }} goneText="This repair was not found" />}
      </div>
    );
  }
  return <StatusForm key={query.data.id} job={query.data} reread={query.refetch} from={state?.from ?? ''} fromDetail={Boolean(state?.detail)} />;
};

function StatusForm({ job, reread, from, fromDetail }: {
  job: ServiceJob; reread: () => Promise<{ data?: ServiceJob; isError: boolean }>; from: string; fromDetail: boolean;
}) {
  const navigate = useNavigate();
  const isAdmin = useAuth().user?.role === 'ADMIN';
  const change = useChangeServiceStatus(job.id);
  const once = useSingleSubmit();
  // What the person saw when they chose; a different status later means somebody else moved the job.
  const [seen, setSeen] = useState(job.status);
  const [chosen, setChosen] = useState<ServiceJobStatus | null>(null);
  const [date, setDate] = useState(todayIso());
  const [repairer, setRepairer] = useState(job.repairBy?.id ?? '');
  const [warranty, setWarranty] = useState<WarrantyStatus>(job.warrantyStatus);
  const [supplier, setSupplier] = useState<Pick<JobSupplier, 'id' | 'name'> | null>(job.supplier ?? null);
  const [otherName, setOtherName] = useState(job.supplier ? '' : job.companyName ?? '');
  const [credit, setCredit] = useState('');
  const [cost, setCost] = useState(job.estimatedPrice ?? '');
  const [tried, setTried] = useState(false);
  const [changed, setChanged] = useState(false);
  const [unanswered, setUnanswered] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  const closed = FINAL_SERVICE_STATUSES.includes(seen);
  const options = closed ? [] : statusMoveOptions(seen, isAdmin, ALL);
  const status = chosen && options.includes(chosen) ? chosen : null;
  const here = status === 'IN_WORKSHOP_REPAIR';
  const outside = Boolean(status && atServiceCentre(status));
  const covered = outside && warranty === 'UNDER_WARRANTY';
  const paid = outside && warranty === 'NO_WARRANTY';
  const returning = status === 'RETURNED_TO_COMPANY';
  // A debit note still standing is kept: the server never writes a second one for the same repair.
  const note = job.returnNote?.status === 'ACTIVE' ? job.returnNote : null;
  const crediting = returning && !note;
  const dateField = status ? dateFieldFor(seen, status) : null;
  // Staff may answer what is still open; an answer already given is an admin's to change.
  const warrantyFixed = !isAdmin && job.warrantyStatus !== 'UNKNOWN';
  const costFixed = !isAdmin && Boolean(job.estimatedPrice);
  const repairers = useRepairers(here);
  const leave = useLeaveWarning(!done && Boolean(status));

  const problems = {
    status: status ? '' : 'Choose the new status',
    date: dateField ? dateProblem(job, dateField, date) : '',
    repairer: here && !repairer ? 'Choose the admin who takes the repair' : '',
    warranty: outside && warranty === 'UNKNOWN' ? 'Say whether the repair is under warranty' : '',
    supplier: covered && !supplier && !otherName.trim() ? 'Choose the supplier who repairs it' : crediting && !supplier ? 'Choose the supplier the product goes back to' : '',
    credit: crediting && !(MONEY.test(credit.trim()) && Number(credit) > 0) ? 'Enter the amount the company credits, such as 25 or 25.50' : '',
    cost: paid && cost.trim() && !MONEY.test(cost.trim()) ? 'Enter an amount such as 25 or 25.50' : '',
  };
  const said = (name: keyof typeof problems) => (tried ? problems[name] : '') || null;
  const wrong = Object.values(problems).some(Boolean);

  // One press of Back leaves this page behind: the job page is not stacked twice.
  const leavePage = () => {
    setDone(true);
    if (fromDetail) navigate(-1);
    else navigate(`/service/${job.id}`, { replace: true, state: { from } });
  };

  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!status || wrong) return;
    setSaving(true); setError(null); setChanged(false);
    try {
      const latest = await reread();
      if (latest.isError || !latest.data) { setError('Could not check the job for newer changes, so nothing was sent. Check the connection and try again.'); return; }
      const now = latest.data.status;
      // The first try got through after all.
      if (unanswered && now === status) { toast.success(`The job is ${STATUS_LABELS[status]}`); leavePage(); return; }
      if (now !== seen) { setSeen(now); setChanged(true); return; }
      await change.mutateAsync({
        status,
        ...(dateField ? { [dateField]: date } : {}),
        ...(here ? { repairById: repairer } : {}),
        ...(outside && warranty !== 'UNKNOWN' ? { warrantyStatus: warranty } : {}),
        ...(outside && supplier ? { supplierId: supplier.id } : outside && otherName.trim() ? { companyName: otherName.trim() } : {}),
        ...(crediting && supplier ? { supplierId: supplier.id, returnAmount: credit.trim() } : {}),
        ...(paid && cost.trim() ? { estimatedPrice: cost.trim() } : {}),
      });
      toast.success('Status updated');
      leavePage();
    } catch (failure) {
      if (answerLost(failure)) setUnanswered(true);
      setError(refusalOrError(failure));
    } finally { setSaving(false); }
  });

  const product = resolveProductDisplay(job);
  const repairerName = repairers.data?.find((admin) => admin.id === repairer)?.fullName ?? (repairer === job.repairBy?.id ? job.repairBy?.fullName : undefined);
  const centre = supplier?.name ?? otherName.trim();
  const rows: [string, React.ReactNode][] = [
    ['Now', <ServiceJobStatusChip key="now" status={seen} />],
    ['After saving', status ? <ServiceJobStatusChip key="after" status={status} /> : null],
    ...(here ? [['Repaired by', repairerName ?? null] as [string, React.ReactNode]] : []),
    ...(outside ? [['Warranty', WARRANTY_LABELS[warranty]], ['Company', centre || null]] as [string, React.ReactNode][] : []),
    ...(covered ? [['Cost to the customer', job.estimatedPrice ? `Under warranty. The estimate of ${formatMoney(job.estimatedPrice)} stays on the job until an admin clears it in Edit.` : 'Free (warranty)'] as [string, React.ReactNode]] : []),
    ...(paid ? [['Cost to the customer', MONEY.test(cost.trim()) ? formatMoney(cost.trim()) : <span key="cost" className="text-amber-700">Not known yet</span>] as [string, React.ReactNode]] : []),
    ...(returning ? [['Company', crediting ? supplier?.name ?? null : job.supplier?.name ?? null],
      ['Debit note', note ? `${formatMoney(note.amount, note.currency)}, already in the supplier's account` : problems.credit ? null : `${formatMoney(credit.trim())} off what the shop owes`]] as [string, React.ReactNode][] : []),
    ...(dateField ? [[DATE_FIELD_LABELS[dateField], date ? formatBusinessDate(date) : null] as [string, React.ReactNode]] : []),
  ];
  const header = <DetailHeader backTo={`/service/${job.id}`} backLabel="Back to the repair" title="Update status"
    subtitle={<span className="user-text" dir="auto">{product.name}{product.model && ` · ${product.model}`} · {job.customer.name}{job.quantity > 1 && ` × ${job.quantity}`}</span>} />;
  const changedNote = changed && (
    <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
      Someone else changed this job. It is now {STATUS_LABELS[seen]}.{closed ? '' : ' Check the choice, then save again.'}
    </p>
  );

  if (closed) {
    return (
      <div className="space-y-4">
        {header}
        {changedNote}
        <Card role="status">
          <p className="font-semibold text-slate-900">This repair is closed ({STATUS_LABELS[seen]}).</p>
          <p className="mt-1 text-sm text-slate-600">{isAdmin ? 'Use Reopen on the repair page before giving it a new status.' : 'An admin can reopen it from the repair page.'}</p>
          <Link to={`/service/${job.id}`} state={{ from }} className="mt-3 inline-block text-sm font-semibold text-brand-700 underline">Open the repair</Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {header}
      <form onSubmit={submit} noValidate>
        <FormLayout summary={(
          <>
            <Summary title="Summary" rows={rows} />
            {changedNote}
            <SaveError error={error} failed="The status was not changed" lostTitle="The status may have changed" lostText="No answer from the server. Press Save status again: the job is read first, so it cannot be done twice." />
            {tried && wrong && <p role="alert" className="text-sm font-semibold text-red-700">Check the marked fields.</p>}
            <FormActions to={`/service/${job.id}`} state={{ from }} saving={saving} disabled={false} label="Save status" cancelLabel="Cancel" />
          </>
        )}>
          <Card dense>
            <fieldset className="space-y-4">
              <legend className="text-base font-semibold text-slate-900">New status</legend>
              {GROUPS.map(({ title, statuses }) => {
                const offered = statuses.filter((value) => options.includes(value));
                if (!offered.length) return null;
                return (
                  <div key={title}>
                    <p className="mb-2 text-xs font-medium text-slate-500">{title}</p>
                    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                      {offered.map((value) => (
                        <Choice key={value} name="status" checked={status === value} onChange={() => setChosen(value)}>{STATUS_LABELS[value]}</Choice>
                      ))}
                    </div>
                  </div>
                );
              })}
              {said('status') && <p role="alert" className="text-sm font-semibold text-red-700">{said('status')}</p>}
            </fieldset>
          </Card>

          {here && (
            <Card dense>
              <h2 className="mb-3 text-base font-semibold text-slate-900">Repair in our workshop</h2>
              <FormField label="Which admin takes the repair?" required error={said('repairer')}>
                {(field) => (
                  <Select {...field} value={repairer} disabled={repairers.isLoading} onChange={(event) => setRepairer(event.target.value)}>
                    <option value="">{repairers.isLoading ? 'Loading admins...' : 'Choose an admin'}</option>
                    {repairers.data?.map((admin) => <option key={admin.id} value={admin.id}>{admin.fullName}</option>)}
                  </Select>
                )}
              </FormField>
              {repairers.isError && <ListFailed what="The admins" retry={() => void repairers.refetch()} />}
            </Card>
          )}

          {outside && (
            <Card dense className="space-y-4">
              <fieldset>
                <legend className="mb-2 text-base font-semibold text-slate-900">Is it under warranty?</legend>
                {warrantyFixed ? <p className="text-sm text-slate-700">{WARRANTY_LABELS[warranty]}. <span className="text-slate-500">Only an admin can change this.</span></p> : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Choice name="warranty" checked={warranty === 'UNDER_WARRANTY'} onChange={() => setWarranty('UNDER_WARRANTY')}>Yes, the supplier covers it</Choice>
                    <Choice name="warranty" checked={warranty === 'NO_WARRANTY'} onChange={() => setWarranty('NO_WARRANTY')}>No, it is a paid repair</Choice>
                  </div>
                )}
                {said('warranty') && <p role="alert" className="mt-2 text-sm font-semibold text-red-700">{said('warranty')}</p>}
              </fieldset>
              {paid && (
                <FormField label="How much will it cost the customer? (USD)" error={said('cost')}
                  hint={costFixed ? 'Only an admin can change the estimate already given.' : 'Leave it empty if the price is not known yet.'}>
                  {(field) => <Input {...field} inputMode="decimal" placeholder="0.00" disabled={costFixed} value={cost} onChange={(event) => setCost(event.target.value)} />}
                </FormField>
              )}
              {warranty !== 'UNKNOWN' && (
                <SupplierChoice jobId={job.id} required={covered} provider={job.warrantyProvider} chosen={supplier} onChoose={(value) => { setSupplier(value); if (value) setOtherName(''); }}
                  otherName={otherName} onOtherName={setOtherName} error={said('supplier')} />
              )}
            </Card>
          )}

          {crediting && (
            <Card dense className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Debit note</h2>
                <p className="mt-1 text-sm text-slate-600">The amount comes off what the shop owes the company and shows in the supplier's account. The repair stays open until the customer is settled.</p>
              </div>
              <SupplierChoice jobId={job.id} label="Which supplier is it returned to?" required provider={job.warrantyProvider} chosen={supplier} onChoose={setSupplier} error={said('supplier')} />
              <FormField label="Amount of the debit note (USD)" required error={said('credit')}>
                {(field) => <Input {...field} inputMode="decimal" placeholder="0.00" value={credit} onChange={(event) => setCredit(event.target.value)} />}
              </FormField>
            </Card>
          )}

          {dateField && (
            <Card dense>
              <FormField label={DATE_FIELD_LABELS[dateField]} error={problems.date || null}>
                {(field) => <Input {...field} type="date" max={todayIso()} value={date} onChange={(event) => setDate(event.target.value)} />}
              </FormField>
            </Card>
          )}
        </FormLayout>
      </form>
      <LeaveDialog leave={leave} />
    </div>
  );
}

function Choice({ name, checked, onChange, children }: { name: string; checked: boolean; onChange: () => void; children: React.ReactNode }) {
  return (
    <label className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium ${checked ? 'border-brand-500 bg-brand-50 text-brand-900' : 'border-slate-200 bg-white text-slate-800 hover:border-brand-300'}`}>
      <input type="radio" name={name} checked={checked} onChange={onChange} className="size-4 shrink-0 accent-brand-600" />
      <span>{children}</span>
    </label>
  );
}

const ListFailed = ({ what, retry }: { what: string; retry: () => void }) => (
  <p role="alert" className="mt-2 text-sm text-red-700">{what} could not be loaded. <button type="button" className="font-semibold underline" onClick={retry}>Retry</button></p>
);

/** The suppliers of the job's branch, or a name typed for one the shop does not buy from. */
function SupplierChoice({ jobId, label, required, provider, chosen, onChoose, otherName = '', onOtherName, error }: {
  /** Without `onOtherName` only a real supplier will do. */
  jobId: string; label?: string; required: boolean; provider: string | null; chosen: Pick<JobSupplier, 'id' | 'name'> | null; onChoose: (supplier: Pick<JobSupplier, 'id' | 'name'> | null) => void;
  otherName?: string; onOtherName?: (name: string) => void; error: string | null;
}) {
  const [search, setSearch] = useState('');
  const list = useJobSuppliers(jobId, useDebouncedValue(search.trim(), 300), !chosen);
  if (chosen) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-200 bg-brand-50 p-3">
        <div className="min-w-0">
          <p className="text-xs text-slate-500">Supplier</p>
          <p className="user-text font-semibold text-slate-900" dir="auto">{chosen.name}</p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => onChoose(null)}>Change supplier</Button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <FormField label={label ?? (required ? 'Which supplier repairs it?' : 'Company (optional)')} required={required} error={error} hint={provider ? `Warranty provider on this job: ${provider}` : undefined}>
        {(field) => <Input {...field} userText dir="auto" maxLength={200} placeholder="Search supplier name or phone" value={search} onChange={(event) => setSearch(event.target.value)} />}
      </FormField>
      <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
        {list.data?.map((supplier) => (
          <button key={supplier.id} type="button" onClick={() => onChoose(supplier)} className="block w-full px-3 py-2 text-start text-sm hover:bg-slate-50">
            <span className="user-text block font-medium text-slate-900" dir="auto">{supplier.name}</span>
            <span className="text-xs text-slate-500">{supplier.companyName && <><bdi dir="auto">{supplier.companyName}</bdi> · </>}<bdi dir="ltr">{supplier.phone}</bdi></span>
          </button>
        ))}
        {list.isLoading && <p role="status" className="p-3 text-sm text-slate-500">Loading suppliers...</p>}
        {list.data?.length === 0 && <p className="p-3 text-sm text-slate-500">{search.trim() ? 'No supplier matches.' : 'This branch has no suppliers yet.'}</p>}
        {list.data?.length === 20 && <p className="p-3 text-xs text-slate-500">Showing the first 20. Search to find others.</p>}
      </div>
      {list.isError && <ListFailed what="The suppliers" retry={() => void list.refetch()} />}
      {onOtherName && (
        <FormField label="Not in the list? Write the name">
          {(field) => <Input {...field} userText dir="auto" maxLength={200} value={otherName} onChange={(event) => onOtherName(event.target.value)} />}
        </FormField>
      )}
    </div>
  );
}
