import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { api } from '../../services/api';
import { useTreasuryContext, useTreasuryMutation, useTreasuryQuery } from './hooks';
import { BoxSelect, ExtrasFrame, FormError, QueryState, Refresh } from './ExtrasUI';
import { Field, fieldClass, Money, Panel, State, tableClass, VoucherLink } from './TreasuryUI';
import { treasuryDate } from './treasury-format';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import type { CashBox } from './types';
import type { ChequeDetails, ChequeRecord } from './extras-types';

export const chequeStatusLabels: Record<ChequeRecord['status'], string> = {
  ON_HAND: 'On hand / في المحفظة',
  DEPOSITED: 'Deposited, pending / مودع بانتظار التحصيل',
  CLEARED: 'Cleared / محصّل',
  BOUNCED: 'Bounced / مرتجع',
  RETURNED_TO_CUSTOMER: 'Returned to customer / أعيد للزبون',
  ISSUED: 'Written, not cleared / محرّر غير مصروف',
  CANCELLED: 'Cancelled / ملغى',
};
export function emptyChequeDetails(): ChequeDetails {
  const today = todayAsBusinessDate();
  return { number: '', bankName: '', partyName: '', issueDate: today, dueDate: today };
}
export function ChequeFields({
  value,
  onChange,
}: {
  value: ChequeDetails;
  onChange: (value: ChequeDetails) => void;
}) {
  return (
    <fieldset className="space-y-4 rounded-lg border border-brand-200 bg-brand-50/40 p-4">
      <legend className="px-1 text-sm font-semibold text-brand-800">
        Cheque details / بيانات الشيك
      </legend>
      <div className="grid gap-4 sm:grid-cols-2">
        {(['number', 'bankName', 'partyName'] as const).map((key) => (
          <Field
            key={key}
            label={
              {
                number: 'Cheque number / رقم الشيك',
                bankName: 'Bank name / اسم المصرف',
                partyName: 'Drawer or payee / الساحب أو المستفيد',
              }[key]
            }
          >
            <input
              className={fieldClass}
              value={value[key]}
              required
              maxLength={160}
              dir="auto"
              onChange={(event) => onChange({ ...value, [key]: event.target.value })}
            />
          </Field>
        ))}
        <Field label="Issue date / تاريخ الإصدار">
          <input
            type="date"
            required
            className={fieldClass}
            value={value.issueDate}
            onChange={(event) => onChange({ ...value, issueDate: event.target.value })}
          />
        </Field>
        <Field label="Due date / تاريخ الاستحقاق">
          <input
            type="date"
            required
            min={value.issueDate}
            className={fieldClass}
            value={value.dueDate}
            onChange={(event) => onChange({ ...value, dueDate: event.target.value })}
          />
        </Field>
      </div>
      <Field
        label="Reason if this number and bank already exist / سبب تكرار الرقم والمصرف"
        help="A duplicate cheque needs an explanation before it can be recorded. / يجب تفسير تكرار الشيك قبل تسجيله."
      >
        <input
          className={fieldClass}
          maxLength={1000}
          dir="auto"
          value={value.duplicateReason ?? ''}
          onChange={(event) => onChange({ ...value, duplicateReason: event.target.value })}
        />
      </Field>
    </fieldset>
  );
}
export function ChequesPage() {
  return (
    <ExtrasFrame
      title="Cheque register / سجل الشيكات"
      intro="Follow received and written cheques through deposit, clearing, bounce and cancellation. / تابع الشيكات المقبوضة والمحرّرة حتى الإيداع والتحصيل أو الارتجاع والإلغاء."
    >
      <ChequesContent />
    </ExtrasFrame>
  );
}
type Action = 'deposit' | 'clear' | 'bounce' | 'return' | 'cancel';
type Target = { cheque: ChequeRecord; action: Action };
function ChequesContent() {
  const [params] = useSearchParams();
  const context = useTreasuryContext(),
    [direction, setDirection] = useState(''),
    [view, setView] = useState(params.get('view') ?? ''),
    [target, setTarget] = useState<Target>(),
    [history, setHistory] = useState<ChequeRecord>();
  const rows = useTreasuryQuery<ChequeRecord[]>('cheques', {
    direction: direction || undefined,
    ...(['DUE_WEEK', 'OVERDUE', 'UNDEPOSITED'].includes(view)
      ? { view }
      : { status: view || undefined }),
  });
  const boxes = useTreasuryQuery<CashBox[]>('boxes');
  return (
    <>
      <Panel
        title="Received & written / المقبوضة والمحرّرة"
        action={<Refresh onClick={() => void rows.refetch()} />}
      >
        <div className="mb-5 grid gap-4 sm:grid-cols-2">
          <Field label="Direction / الاتجاه">
            <select
              className={fieldClass}
              value={direction}
              onChange={(event) => setDirection(event.target.value)}
            >
              <option value="">All cheques / جميع الشيكات</option>
              <option value="IN">Received / مقبوضة</option>
              <option value="OUT">Written / محرّرة</option>
            </select>
          </Field>
          <Field label="View / العرض">
            <select
              className={fieldClass}
              value={view}
              onChange={(event) => setView(event.target.value)}
            >
              <option value="">All statuses / جميع الحالات</option>
              <option value="DUE_WEEK">Due in the next 7 days / تستحق خلال ٧ أيام</option>
              <option value="OVERDUE">Overdue / متأخرة</option>
              <option value="UNDEPOSITED">Not deposited / غير مودعة</option>
              {Object.entries(chequeStatusLabels).map(([status, label]) => (
                <option key={status} value={status}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <p className="mb-5 text-sm leading-6 text-slate-600">
          Record a cheque with its customer or supplier payment. / سجّل الشيك مع دفعة الزبون أو
          المورد.{' '}
          <Link to="/customers" className="font-semibold text-brand-700 underline">
            Customers / الزبائن
          </Link>{' '}
          ·{' '}
          <Link to="/suppliers" className="font-semibold text-brand-700 underline">
            Suppliers / الموردون
          </Link>
        </p>
        <QueryState
          pending={rows.isPending || boxes.isPending}
          error={rows.error ?? boxes.error}
          retry={() => {
            void rows.refetch();
            void boxes.refetch();
          }}
        />
        {rows.data && !rows.error && (
          <ChequeList
            rows={rows.data}
            canWrite={context.canWrite}
            onAction={(cheque, action) => setTarget({ cheque, action })}
            onHistory={setHistory}
          />
        )}
      </Panel>
      {target && (
        <ChequeDecisionDialog
          target={target}
          boxes={boxes.data ?? []}
          onClose={() => setTarget(undefined)}
        />
      )}
      {history && (
        <Modal
          isOpen
          title={`Cheque ${history.number} / الشيك`}
          onClose={() => setHistory(undefined)}
          size="lg"
        >
          <div className="space-y-4">
            <Money value={history.amount} currency={history.currency} />
            <p dir="auto">
              {history.bankName} · {history.partyName}
            </p>
            <ChequePhotos cheque={history} />
            <ol className="space-y-3">
              {history.history.map((item) => (
                <li key={item.id} className="rounded-lg border border-slate-200 p-3">
                  <p className="font-semibold">{chequeStatusLabels[item.toStatus]}</p>
                  <p className="mt-1 text-sm text-slate-600">
                    <bdi>{treasuryDate(item.businessDate)}</bdi> ·{' '}
                    <bdi dir="auto">{item.changedBy.fullName}</bdi>
                  </p>
                  {item.reason && (
                    <p className="mt-2 text-sm" dir="auto">
                      {item.reason}
                    </p>
                  )}
                </li>
              ))}
            </ol>
            {history.depositVoucherId && (
              <VoucherLink id={history.depositVoucherId}>Deposit voucher / سند الإيداع</VoucherLink>
            )}
            {history.clearingVoucherId &&
              history.clearingVoucherId !== history.depositVoucherId && (
                <VoucherLink id={history.clearingVoucherId}>
                  Bank payout / سند الصرف المصرفي
                </VoucherLink>
              )}
          </div>
        </Modal>
      )}
    </>
  );
}
export function ChequeList({
  rows,
  canWrite,
  onAction,
  onHistory,
}: {
  rows: ChequeRecord[];
  canWrite: boolean;
  onAction: (row: ChequeRecord, action: Action) => void;
  onHistory: (row: ChequeRecord) => void;
}) {
  if (!rows.length) return <State kind="empty" />;
  const today = todayAsBusinessDate();
  return (
    <div
      className="overflow-x-auto"
      role="region"
      aria-label="Cheque register / سجل الشيكات"
      tabIndex={0}
    >
      <table className={tableClass}>
        <thead>
          <tr>
            {[
              'Cheque / الشيك',
              'Party / الطرف',
              'Due / الاستحقاق',
              'Amount / المبلغ',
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
          {rows.map((row) => {
            const active = ['ON_HAND', 'DEPOSITED', 'ISSUED'].includes(row.status),
              overdue = active && row.dueDate.slice(0, 10) < today;
            const actions: Action[] =
              row.direction === 'IN'
                ? row.status === 'ON_HAND'
                  ? ['deposit', 'return', 'bounce']
                  : row.status === 'DEPOSITED'
                    ? ['clear', 'bounce']
                    : []
                : row.status === 'ISSUED'
                  ? ['clear', 'bounce', 'cancel']
                  : [];
            return (
              <tr key={row.id}>
                <td>
                  <p className="font-semibold" dir="auto">
                    {row.number}
                  </p>
                  <p className="mt-1 text-sm text-slate-600" dir="auto">
                    {row.bankName}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {row.direction === 'IN' ? 'Received / مقبوض' : 'Written / محرّر'} ·{' '}
                    <bdi dir="auto">{row.branch.name}</bdi>
                  </p>
                </td>
                <td>
                  <p dir="auto">{row.partyName}</p>
                  <p className="mt-1 text-xs text-slate-600" dir="auto">
                    {row.customer?.name ?? row.supplier?.name}
                  </p>
                </td>
                <td>
                  <bdi>{treasuryDate(row.dueDate)}</bdi>
                  {overdue && <p className="mt-1 font-semibold text-red-700">Overdue / متأخر</p>}
                </td>
                <td>
                  <Money value={row.amount} currency={row.currency} />
                </td>
                <td>
                  <span
                    className={`inline-block rounded-md px-2 py-1 text-xs font-semibold ${row.status === 'CLEARED' ? 'bg-emerald-50 text-emerald-800' : ['BOUNCED', 'CANCELLED'].includes(row.status) ? 'bg-red-50 text-red-800' : 'bg-brand-50 text-brand-800'}`}
                  >
                    {chequeStatusLabels[row.status]}
                  </span>
                </td>
                <td>
                  <div className="flex max-w-lg flex-wrap gap-2">
                    {canWrite &&
                      actions.map((action) => (
                        <Button
                          key={action}
                          size="lg"
                          variant={
                            action === 'bounce' || action === 'cancel' ? 'ghost' : 'secondary'
                          }
                          onClick={() => onAction(row, action)}
                        >
                          {
                            {
                              deposit: 'Deposit / إيداع',
                              clear: 'Clear / تحصيل',
                              bounce: 'Bounce / ارتجاع',
                              return: 'Return / إعادة',
                              cancel: 'Cancel / إلغاء',
                            }[action]
                          }
                        </Button>
                      ))}
                    <Button size="lg" variant="ghost" onClick={() => onHistory(row)}>
                      History / السجل
                    </Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
function ChequeDecisionDialog({
  target,
  boxes,
  onClose,
}: {
  target: Target;
  boxes: CashBox[];
  onClose: () => void;
}) {
  const { cheque, action } = target,
    mutation = useTreasuryMutation(),
    [bankBoxId, setBankBoxId] = useState(cheque.bankBoxId ?? ''),
    [fee, setFee] = useState(false),
    [feeBoxId, setFeeBoxId] = useState('');
  const needsBank = action === 'deposit' || (action === 'clear' && cheque.direction === 'OUT'),
    needsReason = ['bounce', 'return', 'cancel'].includes(action);
  const title = {
    deposit: 'Deposit cheque / إيداع الشيك',
    clear: 'Confirm clearing / تأكيد التحصيل',
    bounce: 'Cheque bounced / ارتجاع الشيك',
    return: 'Return cheque to customer / إعادة الشيك للزبون',
    cancel: 'Cancel written cheque / إلغاء الشيك المحرّر',
  }[action];
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      await mutation.mutateAsync({
        path: `cheques/${cheque.id}/${action}`,
        body: {
          businessDate: String(data.get('businessDate')),
          ...(needsBank ? { bankBoxId } : {}),
          ...(needsReason ? { reason: String(data.get('reason')) } : {}),
          ...(fee
            ? {
                bankFee: {
                  amount: String(data.get('feeAmount')),
                  boxId: feeBoxId,
                  note: String(data.get('feeNote')) || undefined,
                },
              }
            : {}),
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
      title={title}
      onClose={() => {
        if (!mutation.isPending) onClose();
      }}
      size="lg"
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="rounded-lg bg-slate-50 p-4">
          <p className="font-semibold" dir="auto">
            {cheque.number} · {cheque.bankName}
          </p>
          <p className="mt-2">
            <Money value={cheque.amount} currency={cheque.currency} />
          </p>
        </div>
        <Field label="Business date / التاريخ">
          <input
            type="date"
            name="businessDate"
            className={fieldClass}
            defaultValue={todayAsBusinessDate()}
            required
          />
        </Field>
        {needsBank && (
          <BoxSelect
            boxes={boxes.filter((box) => box.kind === 'BANK' && box.branchId === cheque.branchId)}
            currency={cheque.currency}
            value={bankBoxId}
            onChange={setBankBoxId}
            label="Bank box / الصندوق المصرفي"
          />
        )}
        {action === 'deposit' && (
          <p className="text-sm leading-6 text-slate-600">
            The cheque stays in the posted wallet balance until clearing. Its amount is reserved. /
            يبقى الشيك ضمن رصيد المحفظة المرحّل حتى التحصيل ويُحجز مبلغه.
          </p>
        )}
        {action === 'clear' && cheque.direction === 'OUT' && (
          <p className="text-sm leading-6 text-slate-600">
            The bank balance goes down on this clearing date. / ينخفض رصيد المصرف بتاريخ التحصيل
            هذا.
          </p>
        )}
        {needsReason && (
          <Field label="Reason / السبب">
            <textarea name="reason" required maxLength={1000} className={fieldClass} dir="auto" />
          </Field>
        )}
        {action === 'bounce' && cheque.direction === 'IN' && (
          <>
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={fee}
                onChange={(event) => setFee(event.target.checked)}
                className="h-4 w-4"
              />
              Record a bank fee / تسجيل رسم مصرفي
            </label>
            {fee && (
              <div className="space-y-4 rounded-lg border border-slate-200 p-4">
                <Field label="Fee amount / قيمة الرسم">
                  <input name="feeAmount" inputMode="decimal" required className={fieldClass} />
                </Field>
                <BoxSelect
                  boxes={boxes.filter((box) => box.branchId === cheque.branchId)}
                  currency={cheque.currency}
                  value={feeBoxId}
                  onChange={setFeeBoxId}
                />
                <Field label="Fee note (optional) / ملاحظة الرسم (اختياري)">
                  <input name="feeNote" className={fieldClass} maxLength={1000} dir="auto" />
                </Field>
              </div>
            )}
          </>
        )}
        <FormError error={mutation.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="lg" variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Back / رجوع
          </Button>
          <Button
            size="lg"
            type="submit"
            isLoading={mutation.isPending}
            variant={needsReason ? 'danger' : 'primary'}
          >
            {title}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Front and back photos (taken on a phone or attached on the PC), loaded on demand. */
export function ChequePhotos({ cheque }: { cheque: ChequeRecord }) {
  const sides = (['FRONT', 'BACK'] as const).filter((side) =>
    cheque.photos?.some((photo) => photo.side === side)
  );
  if (!sides.length) return <p className="text-sm text-slate-600">No cheque photos / لا توجد صور للشيك</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {sides.map((side) => (
        <ChequePhoto key={side} chequeId={cheque.id} side={side} />
      ))}
    </div>
  );
}
function ChequePhoto({ chequeId, side }: { chequeId: string; side: 'FRONT' | 'BACK' }) {
  const [url, setUrl] = useState(''),
    [error, setError] = useState<unknown>(),
    [pending, setPending] = useState(false);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );
  const label = side === 'FRONT' ? 'Front / الوجه' : 'Back / الظهر';
  async function load() {
    setPending(true);
    setError(undefined);
    try {
      const response = await api.get<Blob>(`/treasury/cheques/${chequeId}/photo`, {
        params: { side: side === 'FRONT' ? 'front' : 'back' },
        responseType: 'blob',
      });
      setUrl(URL.createObjectURL(response.data));
    } catch (failure) {
      setError(failure);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3">
      <p className="text-sm font-semibold">{label}</p>
      {url ? (
        <img src={url} alt={`Cheque ${label}`} className="max-h-[50vh] w-full rounded-md object-contain" />
      ) : (
        <Button size="lg" variant="secondary" onClick={() => void load()} isLoading={pending}>
          Load photo / تحميل الصورة
        </Button>
      )}
      <FormError error={error} />
    </div>
  );
}
