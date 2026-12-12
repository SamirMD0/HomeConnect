import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ReceiptText, Plus } from 'lucide-react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { api } from '../../services/api';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import { BoxSelect, CurrencySelect, ExtrasFrame, FormError, QueryState, Refresh } from './ExtrasUI';
import { Field, fieldClass, Money, Panel, State, tableClass } from './TreasuryUI';
import { treasuryDate } from './treasury-format';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import type { CashBox, Currency } from './types';
import type { ExpenseCategory, ExpenseRecord } from './extras-types';

export function ExpensesPage() {
  return (
    <ExtrasFrame
      accountant
      title="Expenses & owner money / المصاريف وأموال المالك"
      intro="Record a payment, attach its bill, and keep corrections in the history. / سجّل المصروف وأرفق الفاتورة واحتفظ بسجل التصحيحات."
    >
      <ExpensesContent />
    </ExtrasFrame>
  );
}
function ExpensesContent() {
  const context = useTreasuryContext(),
    today = todayAsBusinessDate();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`),
    [to, setTo] = useState(today),
    [categoryId, setCategoryId] = useState('');
  const rows = useTreasuryQuery<ExpenseRecord[]>('expenses', {
    from,
    to,
    categoryId: categoryId || undefined,
  });
  const categories = useTreasuryQuery<ExpenseCategory[]>('expense-categories');
  const boxes = useTreasuryQuery<CashBox[]>('boxes');
  const [create, setCreate] = useState(false),
    [manage, setManage] = useState(false),
    [reverse, setReverse] = useState<ExpenseRecord>(),
    [bill, setBill] = useState<ExpenseRecord>();
  const mutation = useTreasuryMutation();
  const [params, setParams] = useSearchParams(),
    selectedId = params.get('expense');
  const selected = useTreasuryQuery<ExpenseRecord>(
    `expenses/${selectedId}`,
    undefined,
    !!selectedId
  );
  return (
    <>
      <Panel
        title="Expense register / سجل المصاريف"
        action={
          <div className="flex flex-wrap gap-2">
            <Refresh onClick={() => void rows.refetch()} />
            {context.admin && (
              <Button
                size="lg"
                variant="secondary"
                disabled={!context.canWrite}
                onClick={() => setManage(true)}
              >
                Categories / الفئات
              </Button>
            )}
            <Button
              size="lg"
              icon={<Plus />}
              disabled={!context.canWrite || !categories.data || !boxes.data}
              onClick={() => setCreate(true)}
            >
              Record expense / تسجيل مصروف
            </Button>
          </div>
        }
      >
        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          <Field label="From / من">
            <input
              type="date"
              value={from}
              max={to}
              onChange={(event) => setFrom(event.target.value)}
              className={fieldClass}
            />
          </Field>
          <Field label="To / إلى">
            <input
              type="date"
              value={to}
              min={from}
              onChange={(event) => setTo(event.target.value)}
              className={fieldClass}
            />
          </Field>
          <Field label="Category / الفئة">
            <select
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
              className={fieldClass}
            >
              <option value="">All categories / جميع الفئات</option>
              {categories.data?.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.nameEn} / {category.nameAr}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <QueryState
          pending={rows.isPending || categories.isPending || boxes.isPending}
          error={rows.error ?? categories.error ?? boxes.error}
          retry={() => {
            void rows.refetch();
            void categories.refetch();
            void boxes.refetch();
          }}
        />
        {rows.data && !rows.error && (
          <ExpenseList
            rows={rows.data}
            canReverse={context.admin && context.canWrite}
            canAttach={context.canWrite}
            onReverse={setReverse}
            onBill={setBill}
          />
        )}
      </Panel>
      {selectedId && (
        <Modal
          isOpen
          size="lg"
          title="Expense detail / تفاصيل المصروف"
          onClose={() => {
            const next = new URLSearchParams(params);
            next.delete('expense');
            setParams(next, { replace: true });
          }}
        >
          <QueryState
            pending={selected.isPending}
            error={selected.error}
            retry={() => void selected.refetch()}
          />
          {selected.data && (
            <ExpenseList
              rows={[selected.data]}
              canReverse={context.admin && context.canWrite}
              canAttach={context.canWrite}
              onReverse={setReverse}
              onBill={setBill}
            />
          )}
        </Modal>
      )}
      {create && (
        <ExpenseDialog
          categories={categories.data ?? []}
          boxes={boxes.data ?? []}
          onClose={() => setCreate(false)}
        />
      )}
      {manage && (
        <CategoryDialog categories={categories.data ?? []} onClose={() => setManage(false)} />
      )}
      {reverse && (
        <Modal
          isOpen
          onClose={() => {
            if (!mutation.isPending) setReverse(undefined);
          }}
          title="Reverse expense / عكس المصروف"
        >
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              try {
                await mutation.mutateAsync({
                  path: `expenses/${reverse.id}/reverse`,
                  body: { reason: String(data.get('reason')) },
                });
                setReverse(undefined);
              } catch {
                /* displayed below */
              }
            }}
          >
            <p className="text-sm text-slate-600">
              The original stays in the register. Record a new expense after reversing. / يبقى الأصل
              في السجل. سجّل مصروفًا جديدًا بعد العكس.
            </p>
            <Money value={reverse.amount} currency={reverse.currency} />
            <Field label="Reason / السبب">
              <textarea className={fieldClass} name="reason" required maxLength={1000} />
            </Field>
            <FormError error={mutation.error} />
            <Button type="submit" variant="danger" size="lg" isLoading={mutation.isPending}>
              Reverse with reason / عكس مع السبب
            </Button>
          </form>
        </Modal>
      )}
      {bill && (
        <BillDialog
          expense={bill}
          onClose={() => setBill(undefined)}
          onSaved={() => void rows.refetch()}
        />
      )}
    </>
  );
}
export function ExpenseList({
  rows,
  canReverse,
  canAttach,
  onReverse,
  onBill,
}: {
  rows: ExpenseRecord[];
  canReverse: boolean;
  canAttach: boolean;
  onReverse: (row: ExpenseRecord) => void;
  onBill: (row: ExpenseRecord) => void;
}) {
  if (!rows.length) return <State kind="empty" />;
  return (
    <div className="overflow-x-auto" role="region" aria-label="Expenses / المصاريف" tabIndex={0}>
      <table className={`${tableClass} text-start`}>
        <thead>
          <tr>
            {[
              'Date / التاريخ',
              'Category / الفئة',
              'Payee & note / المستفيد والملاحظة',
              'Amount / المبلغ',
              'Saved USD / الدولار المحفوظ',
              'Status / الحالة',
              'Actions / الإجراءات',
            ].map((label) => (
              <th key={label} className="text-start">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                <bdi>{treasuryDate(row.businessDate)}</bdi>
                <p className="mt-1 text-xs text-slate-500" dir="auto">
                  {row.branch.name}
                </p>
              </td>
              <td>
                <p>{row.category.nameEn}</p>
                <p lang="ar" dir="rtl" className="text-sm text-slate-600">
                  {row.category.nameAr}
                </p>
                {row.categoryKind !== 'EXPENSE' && (
                  <span className="text-xs text-brand-700">Owner money / أموال المالك</span>
                )}
              </td>
              <td className="max-w-xs whitespace-normal">
                <p dir="auto" className="font-medium">
                  {row.payee || '—'}
                </p>
                <p dir="auto" className="mt-1 text-sm text-slate-600">
                  {row.note}
                </p>
                {row.reference && (
                  <p dir="auto" className="mt-1 text-xs text-slate-500">
                    {row.reference}
                  </p>
                )}
              </td>
              <td>
                <Money
                  value={row.amount}
                  currency={row.currency}
                  className={row.categoryKind === 'CAPITAL_IN' ? 'text-emerald-700' : ''}
                />
              </td>
              <td>
                <Money value={row.baseUsd} currency="USD" />
                <p className="mt-1 text-xs text-slate-500">
                  Rate / السعر <bdi>{row.exchangeRate}</bdi>
                </p>
              </td>
              <td>
                <span
                  className={`rounded-md px-2 py-1 text-xs font-semibold ${row.reversedAt ? 'bg-slate-100 text-slate-700' : 'bg-emerald-50 text-emerald-800'}`}
                >
                  {row.reversedAt ? 'Reversed / معكوس' : 'Posted / مرحّل'}
                </span>
                {row.reversalReason && (
                  <p className="mt-2 max-w-xs whitespace-normal text-xs" dir="auto">
                    {row.reversalReason}
                  </p>
                )}
              </td>
              <td>
                <div className="flex flex-wrap gap-2">
                  {(row.photo || (canAttach && !row.reversedAt)) && (
                    <Button
                      variant="secondary"
                      size="lg"
                      icon={<ReceiptText />}
                      onClick={() => onBill(row)}
                    >
                      {row.photo ? 'View bill / عرض الفاتورة' : 'Attach bill / إرفاق الفاتورة'}
                    </Button>
                  )}
                  {canReverse && !row.reversedAt && (
                    <Button variant="ghost" size="lg" onClick={() => onReverse(row)}>
                      Reverse / عكس
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
/** Owner withdrawals and capital are admin-only; accountants record shop expenses only. */
export function recordableCategories(categories: ExpenseCategory[], admin: boolean) {
  return categories.filter((row) => row.isActive && (admin || row.kind === 'EXPENSE'));
}
function ExpenseDialog({
  categories,
  boxes,
  onClose,
}: {
  categories: ExpenseCategory[];
  boxes: CashBox[];
  onClose: () => void;
}) {
  const context = useTreasuryContext(),
    mutation = useTreasuryMutation();
  const [currency, setCurrency] = useState<Currency>('USD'),
    [boxId, setBoxId] = useState(''),
    [requestId] = useState(() => crypto.randomUUID());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      await mutation.mutateAsync({
        path: 'expenses',
        body: {
          categoryId: String(data.get('categoryId')),
          boxId,
          currency,
          amount: String(data.get('amount')),
          businessDate: String(data.get('businessDate')),
          note: String(data.get('note')),
          payee: String(data.get('payee')) || null,
          reference: String(data.get('reference')) || null,
          requestId,
        },
      });
      onClose();
    } catch {
      /* displayed below */
    }
  }
  return (
    <Modal
      isOpen
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
      title={
        context.admin
          ? 'Record expense or owner movement / تسجيل مصروف أو حركة للمالك'
          : 'Record expense / تسجيل مصروف'
      }
      size="lg"
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Category / الفئة">
            <select name="categoryId" required className={fieldClass} defaultValue="">
              <option value="">Choose / اختر</option>
              {recordableCategories(categories, context.admin).map((row) => (
                <option key={row.id} value={row.id}>
                  {row.nameEn} / {row.nameAr}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Business date / التاريخ">
            <input
              name="businessDate"
              type="date"
              required
              defaultValue={todayAsBusinessDate()}
              readOnly={!context.admin}
              className={fieldClass}
            />
          </Field>
          <CurrencySelect
            value={currency}
            onChange={(value) => {
              setCurrency(value);
              setBoxId('');
            }}
          />
          <Field label="Amount / المبلغ">
            <input
              name="amount"
              required
              inputMode="decimal"
              pattern={currency === 'LBP' ? '[0-9]+' : '[0-9]+(\\.[0-9]{1,2})?'}
              className={fieldClass}
            />
          </Field>
        </div>
        <BoxSelect boxes={boxes} currency={currency} value={boxId} onChange={setBoxId} />
        <p className="text-xs leading-5 text-slate-600">
          Owner capital is money received. Withdrawals and capital stay below profit. / رأس المال
          المضاف هو مبلغ مقبوض. السحوبات ورأس المال منفصلان عن الربح.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Payee (optional) / المستفيد (اختياري)">
            <input name="payee" maxLength={160} className={fieldClass} dir="auto" />
          </Field>
          <Field label="Reference (optional) / المرجع (اختياري)">
            <input name="reference" maxLength={160} className={fieldClass} dir="auto" />
          </Field>
        </div>
        <Field label="Note / الملاحظة">
          <textarea name="note" required maxLength={1000} className={fieldClass} dir="auto" />
        </Field>
        <FormError error={mutation.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" size="lg" disabled={mutation.isPending} onClick={onClose}>
            Cancel / إلغاء
          </Button>
          <Button type="submit" size="lg" isLoading={mutation.isPending}>
            Save movement / حفظ الحركة
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function CategoryDialog({
  categories,
  onClose,
}: {
  categories: ExpenseCategory[];
  onClose: () => void;
}) {
  const [id, setId] = useState(''),
    mutation = useTreasuryMutation(),
    current = categories.find((row) => row.id === id);
  return (
    <Modal
      isOpen
      title="Expense categories / فئات المصاريف"
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
    >
      <form
        key={id}
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          try {
            await mutation.mutateAsync({
              path: id ? `expense-categories/${id}` : 'expense-categories',
              method: id ? 'patch' : 'post',
              body: {
                nameEn: String(data.get('nameEn')),
                nameAr: String(data.get('nameAr')),
                isActive: data.get('isActive') === 'on',
                ...(!id ? { kind: String(data.get('kind')) } : {}),
              },
            });
            onClose();
          } catch {
            /* displayed below */
          }
        }}
      >
        <Field label="Category / الفئة">
          <select className={fieldClass} value={id} onChange={(event) => setId(event.target.value)}>
            <option value="">New category / فئة جديدة</option>
            {categories.map((row) => (
              <option key={row.id} value={row.id}>
                {row.nameEn} / {row.nameAr}
              </option>
            ))}
          </select>
        </Field>
        <Field label="English name / الاسم بالإنكليزية">
          <input
            name="nameEn"
            required
            defaultValue={current?.nameEn}
            className={fieldClass}
            maxLength={160}
          />
        </Field>
        <Field label="Arabic name / الاسم بالعربية">
          <input
            name="nameAr"
            required
            defaultValue={current?.nameAr}
            className={fieldClass}
            dir="rtl"
            lang="ar"
            maxLength={160}
          />
        </Field>
        {!id && (
          <Field label="Kind / النوع">
            <select name="kind" className={fieldClass}>
              <option value="EXPENSE">Expense / مصروف</option>
              <option value="OWNER_WITHDRAWAL">Owner withdrawal / سحب المالك</option>
              <option value="CAPITAL_IN">Capital added / رأس مال مضاف</option>
            </select>
          </Field>
        )}
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={current?.isActive ?? true}
            className="h-4 w-4"
          />
          Active / فعّالة
        </label>
        <FormError error={mutation.error} />
        <Button type="submit" size="lg" isLoading={mutation.isPending}>
          Save category / حفظ الفئة
        </Button>
      </form>
    </Modal>
  );
}
function BillDialog({
  expense,
  onClose,
  onSaved,
}: {
  expense: ExpenseRecord;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [file, setFile] = useState<File>(),
    [url, setUrl] = useState(''),
    [error, setError] = useState<unknown>(),
    [pending, setPending] = useState(false);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );
  async function view() {
    setPending(true);
    setError(undefined);
    try {
      const response = await api.get<Blob>(`/treasury/expenses/${expense.id}/photo`, {
        responseType: 'blob',
      });
      setUrl(URL.createObjectURL(response.data));
    } catch (error) {
      setError(error);
    } finally {
      setPending(false);
    }
  }
  return (
    <Modal
      isOpen
      title="Expense bill / فاتورة المصروف"
      size="lg"
      onClose={() => {
        if (!pending) {
          if (url) URL.revokeObjectURL(url);
          onClose();
        }
      }}
    >
      <div className="space-y-4">
        <p className="text-sm" dir="auto">
          {expense.note}
        </p>
        {expense.photo ? (
          url ? (
            <img
              src={url}
              alt="Expense bill / فاتورة المصروف"
              className="max-h-[65vh] w-full rounded-lg object-contain"
            />
          ) : (
            <Button size="lg" onClick={() => void view()} isLoading={pending}>
              Load bill photo / تحميل صورة الفاتورة
            </Button>
          )
        ) : (
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!file) return;
              setPending(true);
              setError(undefined);
              try {
                await api.post(`/treasury/expenses/${expense.id}/photo`, file, {
                  headers: { 'Content-Type': file.type },
                });
                onSaved();
                onClose();
              } catch (error) {
                setError(error);
              } finally {
                setPending(false);
              }
            }}
          >
            <Field
              label="Bill photo / صورة الفاتورة"
              help="JPEG, PNG or WebP · Up to 8 MB / حتى ٨ ميغابايت"
            >
              <input
                type="file"
                required
                accept="image/jpeg,image/png,image/webp"
                onChange={(event) => setFile(event.target.files?.[0])}
                className={fieldClass}
              />
            </Field>
            <Button size="lg" type="submit" disabled={!file} isLoading={pending}>
              Attach photo / إرفاق الصورة
            </Button>
          </form>
        )}
        <FormError error={error} />
      </div>
    </Modal>
  );
}
