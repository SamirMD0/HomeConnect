import React from 'react';
import { Link } from 'react-router-dom';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';
import { ServiceJob, resolveProductDisplay } from '../types/service.types';
import { REQUEST_TYPE_LABELS, WARRANTY_LABELS } from '../utils/service-labels';
import { ServiceJobAgeBadge } from './ServiceJobAgeBadge';
import { ServiceJobStatusChip } from './ServiceJobStatusChip';
import { BRANCH_COLUMN_LABEL, BranchBadge, useShowBranchColumn } from '../../branches/scope/branch-ui';
import { Table, type Column } from '../../../components/ui/Table';
import { titleColumn } from '../../../components/ui/title-column';

const price = (job: ServiceJob) => job.finalPrice ? formatMoney(job.finalPrice) : job.estimatedPrice ? formatMoney(job.estimatedPrice) : '—';

const typeAndWarranty = (job: ServiceJob) => (
  <>{REQUEST_TYPE_LABELS[job.requestType]}<span className="block text-xs text-slate-500">{WARRANTY_LABELS[job.warrantyStatus]}</span></>
);

export const ServiceJobsTable: React.FC<{ jobs: ServiceJob[]; onOpen: (job: ServiceJob) => void; onCustomer: (job: ServiceJob) => void }> = ({ jobs, onOpen, onCustomer }) => {
  const showBranch = useShowBranchColumn();
  const columns: Column<ServiceJob>[] = [
    {
      header: 'Job',
      accessor: (job) => (
        <div className="whitespace-nowrap">
          <bdi dir="ltr" className="block font-semibold text-slate-900">{job.jobNumber}</bdi>
          <span className="block text-xs text-slate-500">{formatBusinessDate(job.serviceCreatedDate)}</span>
          <ServiceJobAgeBadge serviceCreatedDate={job.serviceCreatedDate} status={job.status} />
        </div>
      ),
    },
    ...(showBranch ? [{ header: BRANCH_COLUMN_LABEL, accessor: (job: ServiceJob) => <BranchBadge branchId={job.branchId} /> }] : []),
    titleColumn<ServiceJob>({
      header: 'Customer & product',
      text: (job) => {
        const product = resolveProductDisplay(job);
        return product.name.length > job.customer.name.length ? product.name : job.customer.name;
      },
      name: (job) => (
        <div className="min-w-0">
          <p>
            <Link className="user-text font-semibold text-slate-900 hover:text-brand-700" dir="auto" to={`/customers/${job.customer.id}`} onClick={(event) => event.stopPropagation()}>{job.customer.name}</Link>
          </p>
          <p className="user-text text-slate-700" dir="auto">{resolveProductDisplay(job).name}{job.quantity > 1 && <bdi dir="ltr" className="font-semibold"> × {job.quantity}</bdi>}</p>
        </div>
      ),
      note: (job) => {
        const model = resolveProductDisplay(job).model;
        return (
          <p className="text-xs text-slate-500">
            <bdi dir="ltr">{job.customer.phone}</bdi>
            {model && <> · <bdi dir="auto">{model}</bdi></>}
          </p>
        );
      },
    }),
    // Narrow windows have no room for this column: the same words sit under the status.
    { header: 'Type & warranty', className: 'hidden xl:table-cell', accessor: (job) => <div>{typeAndWarranty(job)}</div> },
    {
      header: 'Status',
      accessor: (job) => (
        <div>
          <ServiceJobStatusChip status={job.status} />
          <div className="mt-1 xl:hidden">{typeAndWarranty(job)}</div>
        </div>
      ),
    },
    { header: 'Price', align: 'end', accessor: (job) => <span className="whitespace-nowrap font-medium">{price(job)}</span> },
  ];
  return (
    <Table
      data={jobs}
      columns={columns}
      keyExtractor={(job) => job.id}
      onRowClick={onOpen}
      rowActionsLabel={(job) => `Actions for ${job.jobNumber}`}
      rowActions={(job) => [
        { label: 'Open repair', onSelect: () => onOpen(job) },
        { label: 'Open customer', onSelect: () => onCustomer(job) },
      ]}
    />
  );
};
