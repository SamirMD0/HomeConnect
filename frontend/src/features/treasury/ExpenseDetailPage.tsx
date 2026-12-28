import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Card, DetailHeader, FactGroup, Button } from '../../components/ui';
import { Modal } from '../../components/ui/Modal';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { api } from '../../services/api';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import { ExtrasGate, NeedsBranch, NoteInput, ReadProblem, SaveError, useBackTo } from './extras-page';
import { Field, fieldClass, Money, State } from './TreasuryUI';
import { treasuryDate } from './treasury-format';
import { categoryName, expenseTitle, ExpenseStatus } from './ExpensesPage';
import type { ExpenseRecord } from './extras-types';

const LIST = '/treasury/expenses';

export function ExpenseDetailPage() {
  const { expenseId = '' } = useParams();
  return (
    <ExtrasGate accountant>
      <ExpenseDetail key={expenseId} id={expenseId} />
    </ExtrasGate>
  );
}

function ExpenseDetail({ id }: { id: string }) {
  const context = useTreasuryContext();
  const back = useBackTo(LIST);
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const query = useTreasuryQuery<ExpenseRecord>(`expenses/${id}`);
  const row = query.data;
  const retry = () => void query.refetch();
  const backLink = { to: back.to, label: 'Expenses / المصاريف' };
  const reversing = params.get('action') === 'reverse';
  const showReverse = (open: boolean) => setParams(open ? { action: 'reverse' } : {}, { replace: true, state: location.state });

  useEffect(() => {
    if (location.hash === '#bill' && row) document.getElementById('bill')?.scrollIntoView?.();
  }, [location.hash, row?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!row)
    return (
      <>
        <DetailHeader backTo={back.to} backLabel={backLink.label} title="Expense / مصروف" />
        {query.error ? <ReadProblem error={query.error} retry={retry} back={backLink} /> : <State kind="loading" />}
      </>
    );
  const canReverse = context.admin && context.canWrite && !row.reversedAt;
  return (
    <>
      <DetailHeader
        backTo={back.to}
        backLabel={backLink.label}
        title={<bdi>{expenseTitle(row)}</bdi>}
        status={<ExpenseStatus row={row} />}
        actions={
          canReverse && !reversing ? (
            <Button variant="secondary" onClick={() => showReverse(true)}>
              Reverse / عكس
            </Button>
          ) : undefined
        }
      />
      {query.error && <RefreshFailed onRetry={retry} />}
      {!context.canWrite && <NeedsBranch />}
      <FactGroup
        title="Expense detail / تفاصيل المصروف"
        facts={[
          { label: 'Amount / المبلغ', value: <Money value={row.amount} currency={row.currency} className={row.categoryKind === 'CAPITAL_IN' ? 'text-green-700' : ''} /> },
          { label: 'Saved USD / الدولار المحفوظ', value: <><Money value={row.baseUsd} currency="USD" /> <span className="text-slate-500">· Rate / السعر <bdi>{row.exchangeRate}</bdi></span></> },
          { label: 'Category / الفئة', value: <>{categoryName(row.category)}{row.categoryKind !== 'EXPENSE' && <span className="block text-xs text-brand-700">Owner money / أموال المالك</span>}</> },
          { label: 'Date / التاريخ', value: <bdi>{treasuryDate(row.businessDate)}</bdi> },
          { label: 'Payee / المستفيد', value: row.payee ? <bdi>{row.payee}</bdi> : null },
          { label: 'Reference / المرجع', value: row.reference ? <bdi>{row.reference}</bdi> : null },
          { label: 'Branch / الفرع', value: row.branch.name },
          { label: 'Recorded by / سجّله', value: <bdi>{row.createdBy.fullName}</bdi> },
          { label: 'Note / الملاحظة', value: <bdi>{row.note}</bdi> },
          ...(row.reversedAt
            ? [{ label: 'Reversal note / ملاحظة العكس', value: <bdi>{row.reversalReason}</bdi> }]
            : []),
        ]}
      />
      {canReverse && reversing && <Reverse row={row} close={() => showReverse(false)} refresh={retry} />}
      <Bill row={row} canAttach={context.canWrite && !row.reversedAt} refresh={retry} />
    </>
  );
}

function Reverse({ row, close, refresh }: { row: ExpenseRecord; close: () => void; refresh: () => void }) {
  const mutation = useTreasuryMutation();
  const once = useSingleSubmit();
  const [reason, setReason] = useState('');
  const submit = once(async (event: FormEvent) => {
    event.preventDefault();
    try {
      await mutation.mutateAsync({ path: `expenses/${row.id}/reverse`, body: { reason } });
      close();
    } catch {
      // Someone else may have changed it: read it again before the next try.
      refresh();
    }
  });
  return (
    <Card dense>
      <form onSubmit={submit} className="max-w-2xl space-y-3">
        <h2 className="text-base font-semibold">Reverse this expense / عكس المصروف</h2>
        <p className="text-sm text-slate-600">
          <Money value={row.amount} currency={row.currency} /> goes back the way it came. The original stays in the register; record a new expense after reversing. / يبقى الأصل في السجل. سجّل مصروفاً جديداً بعد العكس.
        </p>
        <NoteInput value={reason} onChange={setReason} />
        <SaveError error={mutation.error} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="danger" isLoading={mutation.isPending}>
            Reverse expense / تأكيد العكس
          </Button>
          <Button variant="secondary" disabled={mutation.isPending} onClick={close}>
            Cancel / إلغاء
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Bill({ row, canAttach, refresh }: { row: ExpenseRecord; canAttach: boolean; refresh: () => void }) {
  const once = useSingleSubmit();
  const [file, setFile] = useState<File>();
  const [url, setUrl] = useState('');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const run = (work: () => Promise<void>) =>
    once(async () => {
      setPending(true);
      setError(undefined);
      try {
        await work();
      } catch (failure) {
        setError(failure);
        refresh();
      } finally {
        setPending(false);
      }
    });
  const view = run(async () => {
    if (!url) {
      const response = await api.get<Blob>(`/treasury/expenses/${row.id}/photo`, { responseType: 'blob' });
      setUrl(URL.createObjectURL(response.data));
    }
    setOpen(true);
  });
  const attach = run(async () => {
    if (!file) return;
    await api.post(`/treasury/expenses/${row.id}/photo`, file, { headers: { 'Content-Type': file.type } });
    refresh();
  });
  if (!row.photo && !canAttach) return null;
  return (
    <Card dense id="bill" className="space-y-3">
      <h2 className="text-base font-semibold">Bill photo / صورة الفاتورة</h2>
      {row.photo ? (
        <Button variant="secondary" onClick={() => void view()} isLoading={pending}>
          View bill / عرض الفاتورة
        </Button>
      ) : (
        <form className="max-w-xl space-y-3" onSubmit={(event) => { event.preventDefault(); void attach(); }}>
          <Field label="Bill photo / صورة الفاتورة" help="JPEG, PNG or WebP · Up to 8 MB / حتى ٨ ميغابايت">
            <input type="file" accept="image/jpeg,image/png,image/webp" className={fieldClass} onChange={(event) => setFile(event.target.files?.[0])} />
          </Field>
          <Button type="submit" variant="secondary" disabled={!file} isLoading={pending}>
            Attach photo / إرفاق الصورة
          </Button>
        </form>
      )}
      <SaveError error={error} />
      {open && (
        <Modal isOpen size="lg" title="Expense bill / فاتورة المصروف" onClose={() => setOpen(false)}>
          <img src={url} alt="Expense bill / فاتورة المصروف" className="max-h-[65vh] w-full rounded-lg object-contain" />
        </Modal>
      )}
    </Card>
  );
}
