import { Navigate, Link, useLocation } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Badge, Pagination, Table, TablePanel, buttonClasses, Card } from '../../components/ui';
import type { Column } from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useTreasuryContext, useTreasuryQuery } from './hooks';
import { ExtrasFrame } from './ExtrasUI';
import { DateInput, ReadProblem, useListAddress } from './extras-page';
import { Field, fieldClass, Money, State } from './TreasuryUI';
import { treasuryDate } from './treasury-format';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import type { ExpenseCategory, ExpenseRecord, Paged } from './extras-types';

export const categoryName = (category: ExpenseCategory) => `${category.nameEn} / ${category.nameAr}`;
export const expenseTitle = (row: ExpenseRecord) => row.payee || categoryName(row.category);
export function ExpenseStatus({ row }: { row: ExpenseRecord }) {
  return row.reversedAt ? (
    <Badge tone="neutral">Reversed / معكوس</Badge>
  ) : (
    <Badge tone="success">Posted / مرحّل</Badge>
  );
}

export function ExpensesPage() {
  const location = useLocation();
  const context = useTreasuryContext();
  const old = new URLSearchParams(location.search).get('expense');
  if (old) return <Navigate to={`/treasury/expenses/${old}`} replace />;
  return (
    <ExtrasFrame
      accountant
      title="Expenses & owner money / المصاريف وأموال المالك"
      intro="Record a payment, attach its bill, and keep corrections in the history. / سجّل المصروف وأرفق الفاتورة واحتفظ بسجل التصحيحات."
      actions={
        <>
          {context.admin && (
            <Link to="/treasury/expenses/categories" state={{ from: location.search }} className={buttonClasses('secondary', 'lg')}>
              Categories / الفئات
            </Link>
          )}
          {context.canWrite && (
            <Link to="/treasury/expenses/new" state={{ from: location.search }} className={buttonClasses('primary', 'lg')}>
              <Plus className="size-4" aria-hidden="true" />
              Record expense / تسجيل مصروف
            </Link>
          )}
        </>
      }
    >
      <ExpensesContent />
    </ExtrasFrame>
  );
}

function ExpensesContent() {
  const context = useTreasuryContext();
  const location = useLocation();
  const today = todayAsBusinessDate();
  const { params, page, pageSize, set } = useListAddress();
  const from = params.get('from') || `${today.slice(0, 7)}-01`;
  const to = params.get('to') || today;
  const categoryId = params.get('category') || '';
  const rows = useTreasuryQuery<Paged<ExpenseRecord>>('expenses', {
    from,
    to,
    categoryId: categoryId || undefined,
    page,
    pageSize,
  });
  const categories = useTreasuryQuery<ExpenseCategory[]>('expense-categories');
  const back = { from: location.search };
  const open = (row: ExpenseRecord) => `/treasury/expenses/${row.id}`;
  // The name always has the line to itself; the figures sit under it, so the row menu stays on screen.
  const note = (row: ExpenseRecord) => (
    <span className="block">
      <bdi className="whitespace-nowrap">{treasuryDate(row.businessDate)}</bdi>
      <span className="user-text block text-xs text-slate-500" dir="auto">
        {row.note}
      </span>
    </span>
  );
  const columns: Column<ExpenseRecord>[] = [
    {
      header: 'Date / التاريخ',
      accessor: note,
      longTitle: {
        applies: () => true,
        name: (row) => (
          <Link to={open(row)} state={back} className="user-text font-semibold text-brand-700 hover:underline" dir="auto">
            {expenseTitle(row)}
          </Link>
        ),
        note,
      },
    },
    {
      header: 'Category / الفئة',
      accessor: (row) => (
        <span className="block">
          <bdi>{categoryName(row.category)}</bdi>
          {row.categoryKind !== 'EXPENSE' && <span className="block text-xs text-brand-700">Owner money / أموال المالك</span>}
        </span>
      ),
    },
    {
      header: 'Amount / المبلغ',
      align: 'end',
      accessor: (row) => (
        <Money value={row.amount} currency={row.currency} className={row.categoryKind === 'CAPITAL_IN' ? 'text-green-700' : ''} />
      ),
    },
    { header: 'Status / الحالة', accessor: (row) => <ExpenseStatus row={row} /> },
  ];
  const filtered = Boolean(params.get('from') || params.get('to') || categoryId);
  const retry = () => void rows.refetch();
  return (
    <>
      <Card dense>
        <div className="grid gap-3 sm:grid-cols-3">
          <DateInput label="From / من" value={from} max={to} onChange={(value) => set({ from: value })} />
          <DateInput label="To / إلى" value={to} min={from} onChange={(value) => set({ to: value })} />
          <Field label="Category / الفئة">
            <select className={fieldClass} value={categoryId} onChange={(event) => set({ category: event.target.value })}>
              <option value="">All categories / جميع الفئات</option>
              {categories.data?.map((category) => (
                <option key={category.id} value={category.id}>
                  {categoryName(category)}
                </option>
              ))}
            </select>
          </Field>
          {categories.isError && (
            <p role="alert" className="text-sm text-amber-700 sm:col-start-3">
              Categories could not be loaded. / تعذّر تحميل الفئات.{' '}
              <button type="button" className="font-semibold underline" onClick={() => void categories.refetch()}>Retry</button>
            </p>
          )}
        </div>
      </Card>
      {rows.error && rows.data && <RefreshFailed onRetry={retry} />}
      {!rows.data ? (
        rows.error ? (
          <ReadProblem error={rows.error} retry={retry} back={{ to: '/treasury', label: 'Funds box / الصندوق' }} />
        ) : (
          <State kind="loading" />
        )
      ) : (
        <TablePanel
          footer={
            <Pagination
              currentPage={page}
              totalPages={Math.max(1, Math.ceil(rows.data.total / pageSize))}
              onPageChange={(next) => set({ page: String(next) })}
              pageSize={pageSize}
              onPageSizeChange={(size) => set({ pageSize: String(size) })}
            />
          }
        >
          <Table
            framed={false}
            data={rows.data.rows}
            columns={columns}
            keyExtractor={(row) => row.id}
            rowActions={(row) => [
              { label: 'Open / فتح', to: open(row), state: back },
              ...(context.admin && context.canWrite && !row.reversedAt
                ? [{ label: 'Reverse / عكس', tone: 'danger' as const, to: `${open(row)}?action=reverse`, state: back }]
                : []),
              ...(row.photo || (context.canWrite && !row.reversedAt)
                ? [{ label: row.photo ? 'View bill / عرض الفاتورة' : 'Attach bill / إرفاق الفاتورة', to: `${open(row)}#bill`, state: back }]
                : []),
            ]}
            emptyState={
              <p role="status" className="p-8 text-center text-sm text-slate-600">
                {filtered || page > 1
                  ? 'Nothing matches these filters. Change the dates or the category. / لا نتائج. غيّر التاريخ أو الفئة.'
                  : 'No expenses this month yet. Use “Record expense”. / لا مصاريف هذا الشهر بعد.'}
              </p>
            }
          />
        </TablePanel>
      )}
    </>
  );
}
