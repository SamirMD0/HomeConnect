import { CustomerCsvImportDialog } from '../../features/customers/components/CustomerCsvImportDialog';
import { CustomerMergeDialog } from '../../features/customers/components/CustomerMergeDialog';
import React, { useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Eye, FileSpreadsheet, FileUp, Plus, Printer, Users, X } from 'lucide-react';
import {
  Badge, Button, EmptyState, PageHeader, Pagination, Table, titleColumn, TablePanel, TableToolbar,
  downloadCsv, fetchAllRows, toCsv, useListQuery, usePrintAll, type Column, type ExportColumn,
} from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import { useCreateCustomer } from '../../features/customers/hooks/useCustomers';
import { Customer, CustomerListFilter, CustomerListParams, customersApi } from '../../features/customers/api/customers.api';
import { useCustomerSearch } from '../../features/customers/hooks/useCustomerSearch';
import { CustomerSearchInput } from '../../features/customers/components/CustomerSearchInput';
import { CustomerFormDialog } from '../../features/customers/components/CustomerFormDialog';
import { formatCustomerPhone } from '../../features/customers/utils/format-customer-phone';
import { formatBusinessDate } from '../../features/customer-financial/utils/financial-format';
import { todayAsBusinessDate } from '../../features/customer-financial/utils/business-date';
import { formatDaysAgo } from '../../features/receivables/utils/receivables-tier';
import { businessLabels, englishLabel } from '../../shared/labels/business-labels';
import { BranchScopeContext } from '../../features/branches/scope/BranchScopeProvider';
import {
  BRANCH_COLUMN_LABEL,
  BranchBadge,
  useCreateGuard,
  useShowBranchColumn,
} from '../../features/branches/scope/branch-ui';

const FILTERS: { value: CustomerListFilter | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'withBalance', label: 'With balance' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'noDebt', label: 'No debt' },
  { value: 'inactive', label: 'Inactive' },
  { value: 'sameName', label: 'Same name' },
];

const SORTS = [
  { value: 'name', label: 'Name' },
  { value: 'outstanding', label: 'Outstanding' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'lastPayment', label: 'Last payment' },
  { value: 'createdAt', label: 'Date added' },
];

const emptyCell = <span className="text-slate-400">—</span>;
const statusText = (customer: Customer) => (customer.isActive ? 'Active' : 'Inactive');

export const CustomersListPage: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const navigate = useNavigate();
  const scope = useContext(BranchScopeContext);
  const selection = scope?.selection;
  const showBranch = useShowBranchColumn();
  const createGuard = useCreateGuard();
  const list = useListQuery({
    listKey: 'customers',
    userId: user?.id,
    scope: { branch: selection?.kind === 'branch' ? selection.branchId : selection?.kind },
    defaults: { sort: 'createdAt', direction: 'desc', pageSize: 25 },
  });
  const { page, pageSize, sort } = list.query;
  const chosen = list.query.filters.view as CustomerListFilter | undefined;
  // Same name is offered only in All branches; leaving that view must not hide customers.
  const sameNameGone = chosen === 'sameName' && !showBranch && (!scope || scope.ready);
  const filter = sameNameGone ? undefined : chosen;
  const { update } = list;
  useEffect(() => {
    if (sameNameGone) update({ filters: {} });
  }, [sameNameGone, update]);

  // The rows, the export and the print all come from these parameters.
  const params: Omit<CustomerListParams, 'search'> = {
    page,
    limit: pageSize,
    include: 'financial',
    ...(sort !== 'createdAt' ? { sortBy: sort, sortOrder: sort === 'name' ? 'asc' : 'desc' } : {}),
    ...(filter ? { filter } : {}),
  };
  const customerSearch = useCustomerSearch(params, {
    query: list.query.search,
    setQuery: (search) => update({ search }),
  });
  const { data, isLoading, isError, isFetching, isPlaceholderData, refetch } = customerSearch.customers;
  list.clampPage(isPlaceholderData ? undefined : data?.meta?.pagination.totalPages);

  const [isImportOpen, setIsImportOpen] = useState(false);
  const [mergeCustomerId, setMergeCustomerId] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const createCustomer = useCreateCustomer();

  const allRows = () => fetchAllRows(async (next, size) => {
    const result = await customersApi.getCustomers({ ...params, search: customerSearch.debouncedQuery, page: next, limit: size });
    return { items: result.data, totalPages: result.meta.pagination.totalPages };
  });
  const printing = usePrintAll(allRows, () => toast.error('Print failed. Try again.'));
  const rows = printing.rows ?? data?.data ?? [];

  const exportColumns: ExportColumn<Customer>[] = [
    { header: 'Customer', value: (row) => row.name },
    ...(showBranch ? [{ header: BRANCH_COLUMN_LABEL, value: (row: Customer) => scope?.branches.find((branch) => branch.id === row.branchId)?.name }] : []),
    { header: 'Phone', value: (row) => row.phone, text: true },
    { header: 'Last payment', value: (row) => row.financial?.lastPaymentDate ? formatBusinessDate(row.financial.lastPaymentDate) : '' },
    { header: 'Next due', value: (row) => row.financial?.nextDueDate ? formatBusinessDate(row.financial.nextDueDate) : '' },
    { header: 'Status', value: statusText },
  ];
  const exporting = useRef(false);
  const exportList = async () => {
    if (exporting.current) return;
    exporting.current = true;
    try {
      downloadCsv(`customers-${todayAsBusinessDate()}.csv`, toCsv(exportColumns, await allRows()));
    } catch {
      toast.error('Export failed. Try again.');
    } finally {
      exporting.current = false;
    }
  };

  const sameName = (customer: Customer) => {
    if ((customer.sameNameCount ?? 1) <= 1) return null;
    const label = `${customer.sameNameCount} customers share this name`;
    const mark = 'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-100 text-[11px] font-bold text-amber-800';
    return isAdmin ? (
      <button
        type="button"
        aria-label={`${label}. Review or merge`}
        title={`${label}. Click to review or merge`}
        className={`${mark} hover:bg-amber-200 focus:outline-none focus:ring-2 focus:ring-amber-500/40`}
        onClick={(event) => {
          event.stopPropagation();
          setMergeCustomerId(customer.id);
        }}
      >
        !
      </button>
    ) : (
      <span role="img" aria-label={label} title={label} className={mark}>!</span>
    );
  };

  const nameLine = (customer: Customer) => (
    <span className="inline-flex items-center gap-1.5">
      <span className="user-text font-semibold text-slate-900" dir="auto">{customer.name}</span>
      {sameName(customer)}
    </span>
  );
  const nameNote = (customer: Customer) => customer.matchedInNotesOnly && <span className="text-[11px] text-slate-500">Matched in notes</span>;
  const phone = (customer: Customer) => <bdi dir="ltr" className="whitespace-nowrap">{formatCustomerPhone(customer.phone)}</bdi>;
  const status = (customer: Customer) => <Badge tone={customer.isActive ? 'success' : 'neutral'}>{statusText(customer)}</Badge>;

  const columns: Column<Customer>[] = [
    titleColumn({ header: 'Customer', wrap: 'flex flex-col items-start', text: (customer) => customer.name, name: nameLine, note: nameNote }),
    ...(showBranch
      ? [{ header: BRANCH_COLUMN_LABEL, accessor: (customer: Customer) => <BranchBadge branchId={customer.branchId} /> }]
      : []),
    { header: 'Phone', accessor: phone },
    {
      header: 'Last payment',
      accessor: (customer) => customer.financial?.lastPaymentDate ? (
        <div className="flex flex-col">
          <span>{formatBusinessDate(customer.financial.lastPaymentDate)}</span>
          <span className="text-[11px] text-slate-500">{formatDaysAgo(customer.financial.daysSinceLastPayment)}</span>
        </div>
      ) : emptyCell,
    },
    {
      header: 'Next due',
      accessor: (customer) => customer.financial?.nextDueDate ? formatBusinessDate(customer.financial.nextDueDate) : emptyCell,
    },
    { header: 'Status', accessor: status },
  ];

  const addButton = (
    <Button icon={<Plus />} onClick={() => setIsAddModalOpen(true)} disabled={createGuard.blocked} title={createGuard.reason}>
      Add Customer
    </Button>
  );

  return (
    <div className="space-y-5">
      <CustomerCsvImportDialog open={isImportOpen} onClose={() => setIsImportOpen(false)} />
      {mergeCustomerId && (
        <CustomerMergeDialog customerId={mergeCustomerId} onClose={() => setMergeCustomerId(null)} />
      )}
      <PageHeader
        title={englishLabel(businessLabels.customer.title)}
        icon={<Users />}
        description="Manage your customers and their accounts."
        actions={
          <>
            {/* A printed or exported list holds phone numbers: admins only. */}
            {isAdmin && <Button variant="secondary" icon={<Printer />} onClick={() => { void printing.print(); }}>Print</Button>}
            {isAdmin && (
              <Button
                variant="secondary"
                icon={<FileUp />}
                title={createGuard.blocked ? 'Choose the destination branch in the import dialog' : undefined}
                onClick={() => setIsImportOpen(true)}
              >
                Import CSV
              </Button>
            )}
            {createGuard.blocked && addButton}
          </>
        }
        exports={isAdmin && data?.data.length ? [{ label: 'Export CSV (Excel)', icon: FileSpreadsheet, onSelect: () => { void exportList(); } }] : undefined}
        addNew={createGuard.blocked ? undefined : { label: 'Add Customer', onClick: () => setIsAddModalOpen(true) }}
      />

      <TablePanel
        toolbar={
          <div className="no-print space-y-2">
            <div className="flex flex-wrap items-start gap-2">
              <div className="w-96 max-w-full">
                <CustomerSearchInput
                  value={customerSearch.query}
                  onChange={customerSearch.setQuery}
                  suggestions={customerSearch.suggestions.data}
                  isLoading={isFetching}
                  resultCount={data?.data.length}
                />
              </div>
              <div className="ms-auto">
                <TableToolbar
                  filter={{
                    active: filter ? 1 : 0,
                    content: FILTERS.filter((option) => option.value !== 'sameName' || showBranch).map((option) => (
                      <button
                        type="button"
                        key={option.label}
                        aria-pressed={(filter ?? '') === option.value}
                        className="block w-full rounded-lg px-3 py-2 text-start text-sm hover:bg-slate-100 aria-pressed:bg-brand-50 aria-pressed:font-semibold aria-pressed:text-brand-800"
                        onClick={() => update({ filters: option.value ? { view: option.value } : {} })}
                      >
                        {option.label}
                      </button>
                    )),
                  }}
                  sort={{
                    value: sort,
                    options: SORTS,
                    onChange: (value) => update({ sort: value, direction: value === 'name' ? 'asc' : 'desc' }),
                  }}
                  onRefresh={() => { void refetch(); }}
                />
              </div>
            </div>
            {filter && (
              <button
                type="button"
                onClick={() => update({ filters: {} })}
                className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-sm font-medium text-brand-800 hover:bg-brand-100"
              >
                Filter: {FILTERS.find((option) => option.value === filter)?.label}
                <X aria-hidden="true" className="size-3.5" />
                <span className="sr-only">Show all customers</span>
              </button>
            )}
          </div>
        }
        footer={data?.data.length ? (
          <Pagination
            currentPage={page}
            totalPages={data.meta?.pagination.totalPages || 1}
            onPageChange={list.setPage}
            pageSize={pageSize}
            pageSizeOptions={[10, 25, 50]}
            onPageSizeChange={(size) => update({ pageSize: size })}
          />
        ) : undefined}
      >
        {isLoading && !data ? (
          <div className="flex justify-center p-12" role="status">
            <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-brand-600" />
            <span className="sr-only">Loading customers</span>
          </div>
        ) : isError ? (
          <div role="alert" className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-4 text-red-700">
            <p>Failed to load customers. Please try again.</p>
            <Button variant="secondary" onClick={() => { void refetch(); }}>Retry</Button>
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title={englishLabel(businessLabels.customer.notFound)}
            description={
              customerSearch.debouncedQuery
                ? `No customers matching "${customerSearch.debouncedQuery}"`
                : filter
                  ? 'No customers match this filter.'
                  : 'Get started by creating your first customer.'
            }
            icon={<Users className="w-12 h-12 text-slate-300" />}
            action={!customerSearch.debouncedQuery && !filter ? addButton : undefined}
          />
        ) : (
          <>
            <div
              className="data-table-scroll data-table-scroll-expanded hidden md:block print:block"
              data-testid="customer-scroll-table"
            >
              <Table
                framed={false}
                data={rows}
                columns={columns}
                keyExtractor={(customer) => customer.id}
                onRowClick={(customer) => navigate(`/customers/${customer.id}`)}
                rowActionsLabel={(customer) => `Actions for ${customer.name}`}
                rowActions={(customer) => [{ label: 'View profile', icon: Eye, to: `/customers/${customer.id}` }]}
              />
            </div>
            <div className="grid gap-2 md:hidden print:hidden">
              {rows.map((customer) => (
                <div
                  key={customer.id}
                  onClick={() => navigate(`/customers/${customer.id}`)}
                  className="cursor-pointer rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-sm hover:border-brand-300"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="user-text min-w-0 text-sm font-semibold text-slate-900" dir="auto">{customer.name}</span>
                    {status(customer)}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="flex flex-wrap items-center gap-2">
                      {phone(customer)}
                      {showBranch && <BranchBadge branchId={customer.branchId} />}
                    </span>
                    <Button size="sm" variant="secondary" icon={<Eye />} onClick={(event) => { event.stopPropagation(); navigate(`/customers/${customer.id}`); }}>
                      View profile
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </TablePanel>

      <CustomerFormDialog
        isOpen={isAddModalOpen}
        title="Add New Customer"
        discardTitle="Discard this customer?"
        canManageCreditLimit={isAdmin}
        isSubmitting={createCustomer.isPending}
        onClose={() => setIsAddModalOpen(false)}
        onSave={(formData, done) => createCustomer.mutate(formData as Parameters<typeof createCustomer.mutate>[0], {
          onSuccess: () => setIsAddModalOpen(false),
          onSettled: done,
        })}
      />
    </div>
  );
};
