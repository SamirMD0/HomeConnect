import { useContext, useEffect, useState } from 'react';
import { Pagination, TablePanel, TableToolbar, useListQuery } from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { cn } from '../../lib/cn';
import { isRecordGone } from '../../lib/record-gone';
import { BranchScopeContext } from '../branches/scope/BranchScopeProvider';
import { formatMoney } from '../customer-financial/utils/financial-format';
import { QueryState } from '../treasury/ExtrasUI';
import { useTreasuryContext } from '../treasury/hooks';
import { DepositDialogs } from './DepositDialogs';
import { DepositTable, type DepositAction } from './DepositTable';
import type { DepositFilter, DepositPage, DepositRow } from './deposits.types';
import { useDeposits } from './useDeposits';

const PAGE_SIZE = 25;
const filters: Array<{ value: DepositFilter; label: string; empty: string }> = [
  { value: 'HELD', label: 'Held / المحتفظ بها', empty: 'No deposits held / لا يوجد عربون محتفظ به' },
  { value: 'USED', label: 'Used / المستعملة', empty: 'No used deposits / لا يوجد عربون مستعمل' },
  { value: 'REFUNDED', label: 'Refunded / المردودة', empty: 'No refunded deposits / لا يوجد عربون مردود' },
  { value: 'ALL', label: 'All / الكل', empty: 'No deposits yet / لا يوجد عربون بعد' },
];

interface ListState { status: DepositFilter; search: string; page: number; pageSize: number }
interface ListProps { state: ListState; change: (patch: Partial<Omit<ListState, 'page'>>) => void; setPage: (page: number) => void; customerId?: string }

/** Deposits, for everyone or for one customer. */
export function DepositList({ customerId }: { customerId?: string }) {
  return customerId ? <CustomerDeposits key={customerId} customerId={customerId} /> : <AllDeposits />;
}

function CustomerDeposits({ customerId }: { customerId: string }) {
  const [state, setState] = useState<ListState>({ status: 'ALL', search: '', page: 1, pageSize: PAGE_SIZE });
  return <DepositListView customerId={customerId} state={state}
    change={(patch) => setState((current) => ({ ...current, ...patch, page: 1 }))}
    setPage={(page) => setState((current) => ({ ...current, page }))} />;
}

function AllDeposits() {
  const { user } = useTreasuryContext();
  const selection = useContext(BranchScopeContext)?.selection;
  const { query, update, setPage } = useListQuery({
    listKey: 'deposits', userId: user?.id, defaults: { pageSize: PAGE_SIZE },
    scope: { branch: selection?.kind === 'branch' ? selection.branchId : selection?.kind, role: user?.role },
  });
  const status = (query.filters.status || 'HELD') as DepositFilter;
  return <DepositListView state={{ status, search: query.search, page: query.page, pageSize: query.pageSize }} setPage={setPage}
    change={({ status: next, ...patch }) => update({ ...patch, ...(next ? { filters: { status: next } } : {}) })} />;
}

function DepositListView({ state, change, setPage, customerId }: ListProps) {
  const [open, setOpen] = useState<{ action: DepositAction; row: DepositRow } | null>(null);
  const { data, isPending, error, isPlaceholderData, refetch } = useDeposits({ ...state, customerId });
  const retry = () => void refetch();

  // A saved page can be past the end after rows leave the filter.
  const lastPage = data && !isPlaceholderData ? Math.max(1, data.pagination.totalPages) : undefined;
  useEffect(() => {
    if (lastPage !== undefined && state.page > lastPage) setPage(lastPage);
  });

  if (!data || isRecordGone(error)) return <QueryState pending={isPending} error={error} retry={retry} />;
  const empty = state.search.trim() ? 'No deposit matches this search / لا يوجد عربون يطابق البحث' : filters.find((item) => item.value === state.status)!.empty;

  return (
    <div className="space-y-4">
      {error && <RefreshFailed onRetry={retry} />}
      <Totals summary={data.summary} />
      <TablePanel
        toolbar={
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Deposit status">
              {filters.map((item) => (
                <button key={item.value} type="button" aria-pressed={state.status === item.value} onClick={() => change({ status: item.value })}
                  className={cn('min-h-9 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50',
                    state.status === item.value ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-brand-300 hover:bg-brand-50')}>
                  {item.label}
                </button>
              ))}
            </div>
            <TableToolbar onRefresh={retry} search={{
              value: state.search, onChange: (search) => change({ search }), label: 'Search deposits',
              placeholder: customerId ? 'Search by invoice' : 'Search by customer, phone or invoice',
            }} />
          </div>
        }
        footer={<Pagination currentPage={state.page} totalPages={Math.max(1, data.pagination.totalPages)} onPageChange={setPage} pageSize={state.pageSize} onPageSizeChange={(pageSize) => change({ pageSize })} />}
      >
        {data.items.length === 0
          ? <p className="py-10 text-center text-sm text-slate-600">{empty}</p>
          : <DepositTable rows={data.items} showCustomer={!customerId} onAction={(action, row) => setOpen({ action, row })} />}
      </TablePanel>
      <DepositDialogs open={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function Totals({ summary }: { summary: DepositPage['summary'] }) {
  return (
    <div className="space-y-2">
      <dl aria-label="Deposit totals" className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <dt className="text-sm text-slate-600">Total held / المحتفظ به</dt>
          <dd className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-xl font-bold tabular-nums text-slate-900">
            <span>{formatMoney(summary.held.USD, 'USD')}</span><span>{formatMoney(summary.held.LBP, 'LBP')}</span>
          </dd>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <dt className="text-sm text-slate-600">Deposits held / عدد العربون</dt>
          <dd className="mt-1 text-xl font-bold tabular-nums text-slate-900">{summary.count}</dd>
        </div>
      </dl>
      <div className="text-xs leading-5 text-slate-600">
        <p>Total held is money that could still be refunded, including deposits on invoices not delivered yet. The accounts show only money not yet on a confirmed invoice.</p>
        <p dir="rtl">المحتفظ به هو ما يمكن رده، ومنه العربون على فواتير لم تُسلّم. الحسابات تعرض فقط ما لم يدخل فاتورة مؤكدة.</p>
      </div>
    </div>
  );
}
