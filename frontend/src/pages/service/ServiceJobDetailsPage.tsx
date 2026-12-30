import React, { useState } from 'react';
import { ArchiveX, Check, Edit3, RotateCcw, ShieldAlert, ShieldCheck, ShieldQuestion, Tag } from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Button, buttonClasses } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { DetailHeader } from '../../components/ui/Detail';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { formatBusinessDate, formatMoney } from '../../features/customer-financial/utils/financial-format';
import { ServiceJobAuditList } from '../../features/service/components/ServiceJobAuditList';
import { ServiceJobStatusChip } from '../../features/service/components/ServiceJobStatusChip';
import { ServiceJobPhotos } from '../../features/service/components/ServiceJobPhotos';
import { TerminalWindow } from '../../features/service/components/ServiceJobWindows';
import { useServiceJob } from '../../features/service/hooks/useServiceJobs';
import { FINAL_SERVICE_STATUSES, statusDay } from '../../features/service/utils/service-status';
import { ServiceJob, resolveProductDisplay } from '../../features/service/types/service.types';
import {
  REQUEST_TYPE_LABELS,
  ROUTING_LABELS,
  SERVICE_PROGRESS_STEPS,
  STATUS_LABELS,
  WARRANTY_LABELS,
} from '../../features/service/utils/service-labels';
import { getServiceJobAgeState } from '../../features/service/utils/service-age';
import { ReadProblem } from '../../features/treasury/extras-page';
import { useAuth } from '../../hooks/useAuth';
import { businessLabels, englishLabel } from '../../shared/labels/business-labels';
import { branchIdOf, useRecordBranch } from '../../features/branches/scope/branch-ui';

export const ServiceJobDetailsPage: React.FC = () => {
  const { id = '' } = useParams();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '';
  const notSaved = (location.state as { notSaved?: string } | null)?.notSaved;
  const list = { to: `/service${from}`, label: 'Back to repairs' };
  const { user } = useAuth();
  const jobQuery = useServiceJob(id);
  useRecordBranch(branchIdOf(jobQuery.data));
  const [open, setOpen] = useState<'cancel' | 'reopen' | null>(null);
  if (jobQuery.isLoading)
    return <p role="status" className="p-12 text-center text-slate-500">Loading service job...</p>;
  if (!jobQuery.data)
    return <ReadProblem englishOnly error={jobQuery.error} retry={() => void jobQuery.refetch()} back={list} goneText="This repair was not found" />;
  const job = jobQuery.data;
  const product = resolveProductDisplay(job);
  const isAdmin = user?.role === 'ADMIN';
  const day = statusDay(job);
  const isFinal = FINAL_SERVICE_STATUSES.includes(job.status);
  const age = getServiceJobAgeState(job.serviceCreatedDate, job.status);

  return (
    <div className="space-y-4">
      <DetailHeader
        backTo={list.to}
        backLabel={list.label}
        title={`${product.name}${job.quantity > 1 ? ` × ${job.quantity}` : ''}`}
        subtitle={<bdi dir="ltr">{job.jobNumber}</bdi>}
        actions={(
          <>
            {job.productId && (
              <Link to={`/products/${job.productId}/label`} className={buttonClasses('secondary')}>
                <Tag className="size-4" aria-hidden="true" />{englishLabel(businessLabels.product.printLabel)}
              </Link>
            )}
            <Link to={`/service/${job.id}/edit`} state={{ from, detail: true }} className={buttonClasses('secondary')}>
              <Edit3 className="size-4" aria-hidden="true" />{englishLabel(businessLabels.common.edit)}
            </Link>
            {!isFinal && <Link to={`/service/${job.id}/status`} state={{ from, detail: true }} className={buttonClasses()}>Update status</Link>}
            {isAdmin && !isFinal && <Button variant="secondary" className="text-red-700" icon={<ArchiveX />} onClick={() => setOpen('cancel')}>Cancel job</Button>}
            {isAdmin && isFinal && <Button variant="secondary" icon={<RotateCcw />} onClick={() => setOpen('reopen')}>Reopen</Button>}
          </>
        )}
      />
      {notSaved && (
        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">This job was already saved from your first try. Your later changes were not saved: {notSaved}.</p>
          <p>Correct them in Edit. If the product is wrong, cancel this job and create it again.</p>
        </div>
      )}
      {jobQuery.isError && <RefreshFailed englishOnly onRetry={() => void jobQuery.refetch()} />}
      <Card dense aria-label="Main facts">
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-3 xl:grid-cols-5">
          <Lead label="Model">{product.model || 'Not written'}</Lead>
          <Lead label="Customer"><Link to={`/customers/${job.customer.id}`} className="hover:text-brand-700 hover:underline">{job.customer.name}</Link></Lead>
          <Lead label="Company">{job.supplier
            ? <Link to={`/suppliers/${job.supplier.id}`} className="hover:text-brand-700 hover:underline">{job.supplier.name}</Link>
            : job.companyName || 'Not chosen yet'}</Lead>
          <Lead label="Status"><ServiceJobStatusChip status={job.status} /></Lead>
          <Lead label={day[0]}>{day[1]}</Lead>
        </dl>
      </Card>
      {job.returnNote && (
        <p className={`rounded-lg border p-3 text-sm ${job.returnNote.status === 'ACTIVE' ? 'border-blue-200 bg-blue-50 text-blue-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          Debit note of <strong>{formatMoney(job.returnNote.amount, job.returnNote.currency)}</strong>
          {job.returnNote.status === 'ACTIVE' ? " is in the supplier's account." : " was removed from the supplier's account."}{' '}
          {isAdmin && <Link to={`/suppliers/${job.returnNote.supplierId}`} className="font-semibold underline">Open the supplier</Link>}
        </p>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className="min-w-0 space-y-4">
          <Section title="Summary">
            <Link to={`/customers/${job.customer.id}`} className="user-text block font-semibold text-brand-700" dir="auto">{job.customer.name}</Link>
            <p className="text-sm text-slate-500"><bdi dir="ltr">{job.customer.phone}</bdi></p>
            <Link to={`/service?customerId=${job.customer.id}&status=OPEN%2CCLOSED`} className="mb-3 inline-block text-xs font-medium text-brand-700 underline">All repairs of this customer</Link>
            <Facts values={[
              ['Service type', REQUEST_TYPE_LABELS[job.requestType]],
              ['Warranty', WARRANTY_LABELS[job.warrantyStatus]],
              ['Estimate', job.estimatedPrice ? formatMoney(job.estimatedPrice) : '—'],
              ['Final charge', job.finalPrice ? formatMoney(job.finalPrice) : job.warrantyStatus === 'UNDER_WARRANTY' ? 'Free (warranty)' : '—'],
              ...(age ? [['Open for', <span key="age" className={age.state === 'OVERDUE' ? 'font-semibold text-red-700' : ''}>{age.daysOpen} day{age.daysOpen === 1 ? '' : 's'}{age.state === 'OVERDUE' ? ' — overdue, please follow up' : ''}</span>] as [string, React.ReactNode]] : []),
            ]} />
          </Section>
          <Section title="Timeline">
            <Facts values={[
              ['Received from customer', formatBusinessDate(job.serviceCreatedDate)],
              ['Home visit', dateLabel(job.homeVisitScheduledDate)],
              ['Sent to the company', dateLabel(job.sentToCompanyDate)],
              ['Back from the company', dateLabel(job.receivedFromCompanyDate)],
              ...(job.returnedToCompanyDate ? [['Returned to the company', dateLabel(job.returnedToCompanyDate)] as [string, React.ReactNode]] : []),
              ['Returned to customer', dateLabel(job.returnedToCustomerDate)],
            ]} />
          </Section>
        </aside>
        <div className="min-w-0 space-y-4">
          <ServiceProgress job={job} />
          <WarrantyBanner job={job} />
          <Section title="Product & problem">
            <Facts two values={[
              ['Product', job.productId
                ? <Link key="product" to={`/products?focus=${job.productId}`} className="font-semibold text-brand-700 hover:underline">{product.name}</Link>
                : product.name],
              ['Quantity', job.quantity],
              ['Model', product.model || '—'],
              ['Brand', product.brand || '—'],
              ['Serial number', job.serialNumber || '—'],
              ['Reported problem', job.issueDescription],
              ['Accessories received', job.accessoriesReceived || '—'],
              ['Requested part', job.requestedPartName || '—'],
              ...(job.manualProductNotes ? [['Product notes', job.manualProductNotes] as [string, React.ReactNode]] : []),
            ]} />
          </Section>
          <Section title="Repair route & warranty">
            <Facts two values={[
              ['Repair route', job.routingDecision ? ROUTING_LABELS[job.routingDecision] : 'Not decided yet'],
              ['Taken by', job.repairBy?.fullName ?? '—'],
              ['Company', job.supplier
                ? <Link key="supplier" to={`/suppliers/${job.supplier.id}`} className="font-semibold text-brand-700 hover:underline">{job.supplier.name}</Link>
                : job.companyName || '—'],
              ['Warranty provider', job.warrantyProvider || '—'],
              ['Warranty expiry', dateLabel(job.warrantyExpiresAt)],
              ...(job.warrantyNotes ? [['Warranty notes', job.warrantyNotes] as [string, React.ReactNode]] : []),
              ...(job.priceNotes ? [['Price notes', job.priceNotes] as [string, React.ReactNode]] : []),
              ...(job.cancelledReason && job.cancelledReason !== 'No reason given' ? [['Cancellation note', job.cancelledReason] as [string, React.ReactNode]] : []),
            ]} />
          </Section>
          <Section title="Photos">
            <ServiceJobPhotos serviceJobId={job.id} />
          </Section>
          <Section title="Notes">
            <p className="user-text-pre text-sm text-slate-700" dir="auto">{job.notes || 'No notes.'}</p>
          </Section>
          {isAdmin && (
            <Section title="Change history">
              <ServiceJobAuditList serviceJobId={job.id} />
            </Section>
          )}
        </div>
      </div>
      {open && <TerminalWindow job={job} mode={open} onClose={() => setOpen(null)} />}
    </div>
  );
};

const Lead: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="text-sm text-slate-700">{label}</dt>
    <dd className="user-text mt-0.5 break-words text-lg font-semibold text-slate-900" dir="auto">{children}</dd>
  </div>
);

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <Card dense>
    <h2 className="mb-3 text-base font-semibold text-slate-900">{title}</h2>
    {children}
  </Card>
);
// Long text takes the whole row, so it never becomes a tall narrow column.
const WIDE_FACTS = new Set(['Product', 'Reported problem', 'Product notes', 'Warranty notes', 'Price notes', 'Cancellation note', 'Company']);

const Facts: React.FC<{ values: [string, React.ReactNode][]; two?: boolean }> = ({ values, two }) => (
  <dl className={two ? 'grid gap-3 sm:grid-cols-2' : 'space-y-3'}>
    {values.map(([label, value]) => (
      <div key={label} className={two && WIDE_FACTS.has(label) ? 'min-w-0 sm:col-span-2' : 'min-w-0'}>
        <dt className="text-xs text-slate-500">{label}</dt>
        <dd className="user-text break-words text-sm font-medium text-slate-900" dir="auto">{value}</dd>
      </div>
    ))}
  </dl>
);
const dateLabel = (value: string | null) => (value ? formatBusinessDate(value) : '—');

/** Where the job is on the usual repair path. */
const ServiceProgress: React.FC<{ job: ServiceJob }> = ({ job }) => {
  const current = SERVICE_PROGRESS_STEPS.findIndex((step) => step.statuses.includes(job.status));
  return (
    <Card dense aria-label="Repair progress">
      <ol className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {SERVICE_PROGRESS_STEPS.map((step, index) => {
          const done = index < current;
          const active = index === current;
          return (
            <li key={step.label} className="flex items-center gap-2">
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${done ? 'bg-emerald-600 text-white' : active ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                {done ? <Check className="h-4 w-4" aria-hidden="true" /> : index + 1}
              </span>
              <span className={`text-sm ${active ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>
                {step.label}
                {active && <span className="block text-xs font-normal text-slate-500">{STATUS_LABELS[job.status]}</span>}
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
};

const WarrantyBanner: React.FC<{ job: ServiceJob }> = ({ job }) => {
  const tone = job.warrantyStatus === 'UNDER_WARRANTY'
    ? { box: 'border-blue-200 bg-blue-50 text-blue-900', Icon: ShieldCheck, note: 'Covered by warranty: no charge to the customer unless the warranty excludes this fault.' }
    : job.warrantyStatus === 'NO_WARRANTY'
      ? { box: 'border-amber-200 bg-amber-50 text-amber-900', Icon: ShieldAlert, note: 'Paid repair: agree the estimate with the customer before work starts.' }
      : { box: 'border-slate-200 bg-slate-50 text-slate-800', Icon: ShieldQuestion, note: 'Check the purchase date or warranty card, then set the warranty in Edit.' };
  const { Icon } = tone;
  return (
    <div className={`flex items-start gap-3 rounded-xl border p-4 ${tone.box}`}>
      <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="text-sm">
        <p className="font-semibold">
          {WARRANTY_LABELS[job.warrantyStatus]}
          {job.warrantyExpiresAt && ` · expires ${formatBusinessDate(job.warrantyExpiresAt)}`}
          {job.warrantyProvider && ` · ${job.warrantyProvider}`}
        </p>
        <p className="mt-0.5">{tone.note}</p>
      </div>
    </div>
  );
};
