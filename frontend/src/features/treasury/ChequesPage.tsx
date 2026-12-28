import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { Badge, buttonClasses, Card, Pagination, Table, TablePanel } from '../../components/ui';
import type { BadgeTone, Column } from '../../components/ui';
import { Button } from '../../components/ui/Button';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { api } from '../../services/api';
import { useTreasuryContext, useTreasuryQuery } from './hooks';
import { ExtrasFrame, FormError } from './ExtrasUI';
import { FieldError, NoteInput, ReadProblem, useListAddress } from './extras-page';
import { Field, fieldClass, Money, State } from './TreasuryUI';
import { treasuryDate } from './treasury-format';
import { todayAsBusinessDate } from '../customer-financial/utils/business-date';
import type { ChequeDetails, ChequeRecord, ChequeRow, Paged } from './extras-types';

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
  errors = {},
}: {
  value: ChequeDetails;
  onChange: (value: ChequeDetails) => void;
  errors?: Partial<Record<keyof ChequeDetails, string>>;
}) {
  return (
    <fieldset className="space-y-4 rounded-lg border border-brand-200 bg-brand-50/40 p-4">
      <legend className="px-1 text-sm font-semibold text-brand-800">
        Cheque details / بيانات الشيك
      </legend>
      <div className="grid gap-4 sm:grid-cols-2">
        {(['number', 'bankName', 'partyName'] as const).map((key) => (
          <div key={key} className="space-y-1">
          <Field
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
          <FieldError message={errors[key]} />
          </div>
        ))}
        <div className="space-y-1">
        <Field label="Issue date / تاريخ الإصدار">
          <input
            type="date"
            required
            className={fieldClass}
            value={value.issueDate}
            onChange={(event) => onChange({ ...value, issueDate: event.target.value })}
          />
        </Field>
        <FieldError message={errors.issueDate} />
        </div>
        <div className="space-y-1">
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
        <FieldError message={errors.dueDate} />
        </div>
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={value.allowDuplicate ?? false}
          onChange={(event) =>
            onChange({ ...value, allowDuplicate: event.target.checked, duplicateReason: undefined })
          }
        />
        Record it even if this number and bank already exist / سجّله حتى لو تكرر الرقم والمصرف
      </label>
      {value.allowDuplicate && (
        <NoteInput
          value={value.duplicateReason ?? ''}
          onChange={(duplicateReason) => onChange({ ...value, duplicateReason })}
        />
      )}
    </fieldset>
  );
}
const TONES: Record<ChequeRecord['status'], BadgeTone> = {
  ON_HAND: 'warning',
  DEPOSITED: 'warning',
  ISSUED: 'warning',
  CLEARED: 'success',
  BOUNCED: 'danger',
  RETURNED_TO_CUSTOMER: 'neutral',
  CANCELLED: 'neutral',
};
/** `wrap` lets the two languages share a narrow column, so a row's menu stays on screen. */
export function ChequeStatusBadge({ status, wrap }: { status: ChequeRecord['status']; wrap?: boolean }) {
  return <Badge tone={TONES[status]} className={wrap ? 'whitespace-normal' : undefined}>{chequeStatusLabels[status]}</Badge>;
}
export type ChequeAction = 'deposit' | 'clear' | 'bounce' | 'return' | 'cancel';
export const chequeActionLabels: Record<ChequeAction, string> = {
  deposit: 'Deposit / إيداع',
  clear: 'Clear / تحصيل',
  bounce: 'Bounce / ارتجاع',
  return: 'Return / إعادة',
  cancel: 'Cancel / إلغاء',
};
/** What the server allows for a cheque in this state. */
export function chequeActions(row: Pick<ChequeRecord, 'direction' | 'status'>): ChequeAction[] {
  if (row.direction === 'IN') {
    if (row.status === 'ON_HAND') return ['deposit', 'return', 'bounce'];
    return row.status === 'DEPOSITED' ? ['clear', 'bounce'] : [];
  }
  return row.status === 'ISSUED' ? ['clear', 'bounce', 'cancel'] : [];
}
export const isOverdue = (row: Pick<ChequeRecord, 'status' | 'dueDate'>) =>
  ['ON_HAND', 'DEPOSITED', 'ISSUED'].includes(row.status) && row.dueDate.slice(0, 10) < todayAsBusinessDate();

const DUE_VIEWS = ['DUE_WEEK', 'OVERDUE', 'UNDEPOSITED'];
const TABS = [
  ['', 'All / الكل'],
  ['IN', 'Received / مقبوضة'],
  ['OUT', 'Written / محرّرة'],
];

export function ChequesPage() {
  const context = useTreasuryContext();
  const location = useLocation();
  const direction = new URLSearchParams(location.search).get('direction') === 'OUT' ? 'OUT' : 'IN';
  return (
    <ExtrasFrame
      title="Cheque register / سجل الشيكات"
      intro="Follow received and written cheques through deposit, clearing, bounce and cancellation. / تابع الشيكات المقبوضة والمحرّرة حتى الإيداع والتحصيل أو الارتجاع والإلغاء."
      actions={
        context.canWrite ? (
          <Link
            to={`/treasury/cheques/new?direction=${direction}`}
            state={{ from: location.search }}
            className={buttonClasses('primary', 'lg')}
          >
            <Plus className="size-4" aria-hidden="true" />
            Add cheque / إضافة شيك
          </Link>
        ) : undefined
      }
    >
      <ChequesContent />
    </ExtrasFrame>
  );
}

function ChequesContent() {
  const context = useTreasuryContext();
  const location = useLocation();
  const { params, page, pageSize, set } = useListAddress();
  const direction = ['IN', 'OUT'].includes(params.get('direction') ?? '') ? params.get('direction')! : '';
  const view = params.get('view') ?? '';
  const rows = useTreasuryQuery<Paged<ChequeRow>>('cheques', {
    direction: direction || undefined,
    ...(DUE_VIEWS.includes(view) ? { view } : { status: view || undefined }),
    page,
    pageSize,
  });
  const saved = location.state as { saved?: string; receipt?: string } | null;
  const back = { from: location.search };
  const open = (row: ChequeRow) => `/treasury/cheques/${row.id}`;
  // The name always has the line to itself; the figures sit under it, so the row menu stays on screen.
  const info = (row: ChequeRow) => (
    <span className="block">
      <bdi className="font-semibold">{row.number}</bdi>
      <span className="block text-xs text-slate-500"><bdi>{row.bankName}</bdi></span>
      <span className="block text-xs text-slate-500">{row.direction === 'IN' ? 'Received / مقبوض' : 'Written / محرّر'}</span>
    </span>
  );
  const columns: Column<ChequeRow>[] = [
    {
      header: 'Cheque / الشيك',
      accessor: info,
      longTitle: {
        applies: () => true,
        name: (row) => {
          const account = row.customer?.name ?? row.supplier?.name;
          return (
            <>
              <Link to={open(row)} state={back} className="user-text font-semibold text-brand-700 hover:underline" dir="auto">
                {row.partyName}
              </Link>
              {account && account !== row.partyName && (
                <span className="user-text ms-2 text-xs text-slate-500" dir="auto">{account}</span>
              )}
            </>
          );
        },
        note: info,
      },
    },
    {
      header: 'Due / الاستحقاق',
      accessor: (row) => (
        <span className="block whitespace-nowrap">
          <bdi>{treasuryDate(row.dueDate)}</bdi>
          {isOverdue(row) && <span className="block text-xs font-semibold text-red-700">Overdue / متأخر</span>}
        </span>
      ),
    },
    { header: 'Amount / المبلغ', align: 'end', accessor: (row) => <Money value={row.amount} currency={row.currency} /> },
    { header: 'Status / الحالة', accessor: (row) => <ChequeStatusBadge status={row.status} wrap /> },
  ];
  return (
    <>
      {saved?.saved && (
        <p role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm font-semibold text-green-800">
          {saved.saved}
          {saved.receipt && (
            <Link to={`/payments/${saved.receipt}/receipt`} className="ms-3 underline">
              Print receipt / طباعة الإيصال
            </Link>
          )}
        </p>
      )}
      <Card dense className="space-y-3">
        <div role="group" aria-label="Direction / الاتجاه" className="flex flex-wrap gap-2">
          {TABS.map(([value, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={direction === value}
              onClick={() => set({ direction: value })}
              className={buttonClasses('secondary', 'md', direction === value ? 'border-brand-600 text-brand-700' : '')}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="max-w-sm">
          <Field label="Due date or status / الاستحقاق أو الحالة">
            <select className={fieldClass} value={view} onChange={(event) => set({ view: event.target.value })}>
              <option value="">All cheques / جميع الشيكات</option>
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
      </Card>
      {rows.error && rows.data && <RefreshFailed onRetry={() => void rows.refetch()} />}
      {!rows.data ? (
        rows.error ? (
          <ReadProblem error={rows.error} retry={() => void rows.refetch()} back={{ to: '/treasury', label: 'Funds box / الصندوق' }} />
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
              ...(context.canWrite
                ? chequeActions(row).map((action) => ({
                    label: chequeActionLabels[action],
                    to: `${open(row)}?action=${action}`,
                    state: back,
                    ...(action === 'bounce' || action === 'cancel' ? { tone: 'danger' as const } : {}),
                  }))
                : []),
            ]}
            emptyState={
              <p role="status" className="p-8 text-center text-sm text-slate-600">
                {view || direction || page > 1
                  ? 'No cheque matches these filters. / لا شيكات تطابق هذا العرض.'
                  : 'No cheques yet. Use “Add cheque”. / لا شيكات بعد.'}
              </p>
            }
          />
        </TablePanel>
      )}
    </>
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
