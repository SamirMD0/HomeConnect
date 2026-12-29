import { useState, type FormEvent } from 'react';
import { useSearchParams, useLocation, Navigate } from 'react-router-dom';
import { Badge, Card, DetailHeader } from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import { ExtrasGate, FieldError, FormActions, LeaveAsk, NeedsBranch, ReadProblem, SaveError, useBackTo } from './extras-page';
import { Field, fieldClass, State } from './TreasuryUI';
import { categoryName } from './ExpensesPage';
import type { ExpenseCategory } from './extras-types';

const LIST = '/treasury/expenses';
const KINDS: Record<ExpenseCategory['kind'], string> = {
  EXPENSE: 'Expense / مصروف',
  OWNER_WITHDRAWAL: 'Owner withdrawal / سحب المالك',
  CAPITAL_IN: 'Capital added / رأس مال مضاف',
};

export function ExpenseCategoriesPage() {
  const context = useTreasuryContext();
  if (context.user && !context.admin) return <Navigate to={LIST} replace />;
  return (
    <ExtrasGate>
      <Categories />
    </ExtrasGate>
  );
}

function Categories() {
  const context = useTreasuryContext();
  const back = useBackTo(LIST);
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const query = useTreasuryQuery<ExpenseCategory[]>('expense-categories');
  const id = params.get('category') ?? '';
  const current = query.data?.find((row) => row.id === id);
  const choose = (next: string) => setParams(next ? { category: next } : {}, { replace: true, state: location.state });
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState('');
  const leave = useLeaveWarning(dirty, () => setDirty(false), true);
  /** Another category replaces the form, so what was typed is asked about first. */
  const pick = (next: string) => {
    if (next !== id) leave.ask(() => { setMessage(''); choose(next); });
  };
  return (
    <>
      <DetailHeader backTo={back.to} backLabel="Expenses / المصاريف" title="Expense categories / فئات المصاريف" />
      {!context.canWrite && <NeedsBranch />}
      {query.error && query.data && <RefreshFailed onRetry={() => void query.refetch()} />}
      {!query.data ? (
        query.error ? (
          <ReadProblem error={query.error} retry={() => void query.refetch()} back={{ to: back.to, label: 'Expenses / المصاريف' }} />
        ) : (
          <State kind="loading" />
        )
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <CategoryForm
            key={current?.id ?? 'new'}
            current={current}
            back={back}
            message={message}
            onDirty={(value) => { setDirty(value); if (value) setMessage(''); }}
            onSaved={(text) => { setDirty(false); setMessage(text); choose(''); }}
            choose={pick}
            categories={query.data}
            refresh={() => void query.refetch()}
          />
          <Card dense>
            <h2 className="mb-2 text-base font-semibold">All categories / جميع الفئات</h2>
            {query.data.length === 0 ? (
              <p className="text-sm text-slate-600">No category yet. Add the first one. / لا فئات بعد.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {query.data.map((row) => (
                  <li key={row.id} className="py-2">
                    <button type="button" aria-current={row.id === id ? 'true' : undefined} onClick={() => pick(row.id)}
                      className="user-text text-start text-sm font-semibold text-brand-700 hover:underline">
                      {categoryName(row)}
                    </button>
                    <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      {KINDS[row.kind]}
                      {!row.isActive && <Badge tone="neutral">Inactive / غير فعّالة</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
      <LeaveAsk leave={leave} />
    </>
  );
}

function CategoryForm({ current, categories, back, message, onDirty, onSaved, choose, refresh }: {
  current?: ExpenseCategory;
  categories: ExpenseCategory[];
  back: { to: string };
  message: string;
  onDirty: (value: boolean) => void;
  onSaved: (message: string) => void;
  choose: (id: string) => void;
  refresh: () => void;
}) {
  const context = useTreasuryContext();
  const mutation = useTreasuryMutation();
  const once = useSingleSubmit();
  // A new category's key: a retry after a lost answer cannot add it twice.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const start = { nameEn: current?.nameEn ?? '', nameAr: current?.nameAr ?? '', kind: current?.kind ?? 'EXPENSE', isActive: current?.isActive ?? true };
  const [value, setValue] = useState(start);
  const [tried, setTried] = useState(false);
  const change = (patch: Partial<typeof start>) => {
    const next = { ...value, ...patch };
    setValue(next);
    onDirty(JSON.stringify(next) !== JSON.stringify(start));
  };
  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!context.canWrite || !value.nameEn.trim() || !value.nameAr.trim()) return;
    const { kind, ...names } = value;
    try {
      await mutation.mutateAsync({
        path: current ? `expense-categories/${current.id}` : 'expense-categories',
        method: current ? 'patch' : 'post',
        body: current ? names : { ...names, kind, requestId },
      });
      setRequestId(crypto.randomUUID());
      setValue(start);
      setTried(false);
      onSaved('Category saved / حُفظت الفئة');
    } catch {
      refresh();
    }
  });
  return (
    <Card dense>
      <form onSubmit={submit} noValidate className="space-y-4">
        <Field label="Category / الفئة">
          <select className={fieldClass} value={current?.id ?? ''} onChange={(event) => choose(event.target.value)}>
            <option value="">New category / فئة جديدة</option>
            {categories.map((row) => (
              <option key={row.id} value={row.id}>{categoryName(row)}</option>
            ))}
          </select>
        </Field>
        <Field label="English name / الاسم بالإنكليزية">
          <input className={fieldClass} maxLength={160} value={value.nameEn} onChange={(event) => change({ nameEn: event.target.value })} />
        </Field>
        <FieldError message={tried && !value.nameEn.trim() ? 'Enter the English name / أدخل الاسم بالإنكليزية' : ''} />
        <Field label="Arabic name / الاسم بالعربية">
          <input className={fieldClass} dir="rtl" lang="ar" maxLength={160} value={value.nameAr} onChange={(event) => change({ nameAr: event.target.value })} />
        </Field>
        <FieldError message={tried && !value.nameAr.trim() ? 'Enter the Arabic name / أدخل الاسم بالعربية' : ''} />
        {!current && (
          <Field label="Kind / النوع">
            <select className={fieldClass} value={value.kind} onChange={(event) => change({ kind: event.target.value as ExpenseCategory['kind'] })}>
              {Object.entries(KINDS).map(([kind, label]) => (
                <option key={kind} value={kind}>{label}</option>
              ))}
            </select>
          </Field>
        )}
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" className="h-4 w-4" checked={value.isActive} onChange={(event) => change({ isActive: event.target.checked })} />
          Active / فعّالة
        </label>
        {message && <p role="status" className="text-sm font-semibold text-green-700">{message}</p>}
        <SaveError error={mutation.error} />
        <FormActions to={back.to} saving={mutation.isPending} disabled={!context.canWrite} label="Save category / حفظ الفئة" />
      </form>
    </Card>
  );
}
