import React from 'react';
import { Plus, Wrench } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useCustomerServiceJobs } from '../hooks/useServiceJobs';
import { ServiceJobStatusChip } from './ServiceJobStatusChip';
import { resolveProductDisplay } from '../types/service.types';
import { formatBusinessDate } from '../../customer-financial/utils/financial-format';
import { businessLabels, englishLabel } from '../../../shared/labels/business-labels';
import { buttonClasses } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { RefreshFailed } from '../../../components/ui/RefreshFailed';

export const CustomerServiceJobsSection: React.FC<{ customerId: string }> = ({ customerId }) => {
  const jobs = useCustomerServiceJobs(customerId, { status: ['OPEN', 'CLOSED'], pageSize: 5 });
  const active = useCustomerServiceJobs(customerId, { status: ['OPEN'], pageSize: 1 });
  const total = jobs.data?.pagination.totalItems;
  const open = active.data?.pagination.totalItems;
  const failed = jobs.isError || active.isError;
  const retry = () => { void jobs.refetch(); void active.refetch(); };
  return (
    <Card dense>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Wrench className="h-5 w-5 text-brand-600" aria-hidden="true" />
            <h2 className="text-lg font-semibold text-slate-800">{englishLabel(businessLabels.service.jobs)}</h2>
            {total !== undefined && open !== undefined && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{open} open / {total} total</span>}
          </div>
          <p className="mt-1 text-sm text-slate-500">Maintenance history</p>
        </div>
        <Link to={`/service/new?customerId=${customerId}`} className={buttonClasses()}><Plus aria-hidden="true" className="size-4" />{englishLabel(businessLabels.service.newJob)}</Link>
      </div>
      {failed && jobs.data && <div className="mt-3"><RefreshFailed englishOnly onRetry={retry} /></div>}
      <div className="mt-4 divide-y divide-slate-100">
        {jobs.isLoading ? <p role="status" className="py-5 text-sm text-slate-500">Loading service jobs...</p>
          : !jobs.data ? (
            <p role="alert" className="py-5 text-sm text-red-700">
              Service jobs could not be loaded. <button type="button" className="font-semibold underline" onClick={retry}>Retry</button>
            </p>
          ) : jobs.data.items.length ? jobs.data.items.map((job) => {
            const product = resolveProductDisplay(job);
            return (
              <Link key={job.id} to={`/service/${job.id}`} className="block py-3 hover:bg-slate-50">
                <p dir="auto" className="user-text font-semibold text-slate-900">{product.name}{product.model ? ` · ${product.model}` : ''}{job.quantity > 1 && <bdi dir="ltr"> × {job.quantity}</bdi>}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
                  <bdi dir="ltr">{job.jobNumber}</bdi>
                  <span>{formatBusinessDate(job.serviceCreatedDate)}</span>
                  <ServiceJobStatusChip status={job.status} />
                </p>
              </Link>
            );
          }) : (
            <div className="py-8 text-center">
              <Wrench className="mx-auto h-7 w-7 text-slate-300" aria-hidden="true" />
              <p className="mt-2 text-sm text-slate-500">No service jobs yet.</p>
            </div>
          )}
      </div>
      {(total ?? 0) > 5 && <Link to={`/service?customerId=${customerId}&status=OPEN%2CCLOSED`} className="mt-4 inline-block text-sm font-medium text-brand-700">View all service jobs</Link>}
    </Card>
  );
};
