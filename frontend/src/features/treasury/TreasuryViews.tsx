import { ArrowRight, Check, Printer, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Table, type Column } from '../../components/ui/Table';
import { titleColumn } from '../../components/ui/title-column';
import { businessDateOf } from '../customer-financial/utils/business-date';
import { kindLabels, treasuryDate } from './treasury-format';
import { Money, State, Status, VoucherLink } from './TreasuryUI';
import type { CashBox, DailyClose, Shortage, Voucher } from './types';

/** Same rule as the PC: these boxes cannot be closed before their first count. */
export const needsFirstCount = (box: CashBox) =>
  !box.openedAt &&
  box.kind !== 'CHEQUE_WALLET' &&
  (box.kind !== 'CUSTODY' || box.balance.startsWith('-'));

export type BoxAction = 'open' | 'adjust' | 'close' | 'handover' | 'transfer' | 'settings';
export function BoxCards({
  boxes,
  admin,
  userId,
  canWrite,
  onAction,
  onStatement,
}: {
  boxes: CashBox[];
  admin: boolean;
  userId?: string;
  canWrite: boolean;
  onAction: (action: BoxAction, box: CashBox) => void;
  onStatement: (box: CashBox) => void;
}) {
  if (!boxes.length) return <State kind="empty" />;
  return (
    <div className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-3">
      {boxes.map((box) => (
        <section
          key={box.id}
          className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          <div className="flex flex-wrap justify-between gap-2">
            <span className="text-xs font-semibold text-slate-600">{kindLabels[box.kind]}</span>
            <span className="text-xs font-medium text-slate-600">
              <bdi dir="auto">{box.branch.name}</bdi> · {box.currency}
            </span>
          </div>
          <h2 className="mt-3 break-words text-lg font-semibold text-slate-900">
            <bdi dir="auto">{box.name}</bdi>
          </h2>
          {box.ownerUser && (
            <p className="mt-1 text-sm text-slate-600">
              <bdi dir="auto">{box.ownerUser.fullName}</bdi>
            </p>
          )}
          <p className="mt-4 overflow-x-auto text-2xl">
            <Money value={box.balance} currency={box.currency} />
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {!box.openedAt && (
              <span className="rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900">
                {needsFirstCount(box)
                  ? 'Count this box first / عُدّ الصندوق أولاً'
                  : 'Not counted yet / لم يُجرد بعد'}
              </span>
            )}
            {!box.isActive && (
              <span className="rounded-md bg-slate-100 px-2 py-1 text-xs">Inactive / غير نشط</span>
            )}
            {box.allowNegative && (
              <span className="text-xs text-slate-600">Overdraft allowed / سحب على المكشوف</span>
            )}
          </div>
          <dl className="mt-4 space-y-2 border-t border-slate-100 pt-3 text-sm">
            {box.kind === 'BANK' && box.chequesWrittenNotCleared !== undefined && (
              <>
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-slate-600">
                    Cheques written, not cleared / شيكات محرّرة غير مصروفة
                  </dt>
                  <dd>
                    <Money
                      value={box.chequesWrittenNotCleared}
                      currency={box.currency}
                      className="text-amber-900"
                    />
                  </dd>
                </div>
                <div className="flex flex-wrap justify-between gap-2">
                  <dt className="text-slate-600">
                    Expected after assigned cheques / المتوقع بعد الشيكات المعيّنة
                  </dt>
                  <dd>
                    <Money
                      value={box.expectedBankBalanceAfterAssignedCheques ?? box.balance}
                      currency={box.currency}
                    />
                  </dd>
                </div>
                {box.unassignedChequesWrittenNotCleared &&
                  !/^0(?:\.0+)?$/.test(box.unassignedChequesWrittenNotCleared) && (
                    <div className="rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-900">
                      Unassigned written cheques in this branch and currency / شيكات محرّرة لم
                      يُعيّن مصرفها في هذا الفرع وبهذه العملة:{' '}
                      <Money
                        value={box.unassignedChequesWrittenNotCleared}
                        currency={box.currency}
                      />
                    </div>
                  )}
              </>
            )}
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-slate-600">
                {box.kind === 'CHEQUE_WALLET'
                  ? 'Pending deposit / إيداع معلّق'
                  : 'Pending handover / تسليم معلّق'}
              </dt>
              <dd>
                <Money
                  value={box.reservedAmount}
                  currency={box.currency}
                  className="text-amber-900"
                />
              </dd>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <dt className="text-slate-600">Spendable / متاح للصرف</dt>
              <dd>
                <Money value={box.spendableBalance} currency={box.currency} />
              </dd>
            </div>
            {box.closedThrough && (
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-slate-600">Closed through / مقفل حتى</dt>
                <dd>
                  <bdi>{treasuryDate(box.closedThrough)}</bdi>
                </dd>
              </div>
            )}
          </dl>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => onStatement(box)}>
              Statement / كشف
            </Button>
            {canWrite && box.isActive && box.kind !== 'CHEQUE_WALLET' && (
              <>
                {!needsFirstCount(box) && (
                  <Button variant="secondary" onClick={() => onAction('close', box)}>
                    Close day / إقفال اليوم
                  </Button>
                )}
                {box.kind === 'CUSTODY' && box.ownerUserId === userId && (
                  <Button onClick={() => onAction('handover', box)}>Hand over / تسليم</Button>
                )}
                {admin && needsFirstCount(box) && (
                  <Button variant="secondary" onClick={() => onAction('open', box)}>
                    Open box / افتتاح
                  </Button>
                )}
                {admin && (
                  <Button variant="secondary" onClick={() => onAction('adjust', box)}>
                    Adjustment / تسوية
                  </Button>
                )}
                {admin && box.kind !== 'CUSTODY' && (
                  <Button variant="secondary" onClick={() => onAction('transfer', box)}>
                    Transfer / تحويل
                  </Button>
                )}
              </>
            )}
            {admin && canWrite && box.kind !== 'CHEQUE_WALLET' && (
              <Button variant="ghost" onClick={() => onAction('settings', box)}>
                Settings / إعدادات
              </Button>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
export function PendingHandovers({
  vouchers,
  canWrite,
  decide,
  linkState,
}: {
  vouchers: Voucher[];
  canWrite: boolean;
  decide: (voucher: Voucher, decision: 'confirm' | 'reject') => void;
  linkState?: unknown;
}) {
  const names = (v: Voucher) => `${v.createdBy.fullName} → ${v.toBox?.name ?? ''}`;
  return (
    <Table
      framed={false}
      data={vouchers}
      keyExtractor={(v) => v.id}
      emptyState={
        <EmptyState
          title="No handovers are waiting / لا تسليمات بانتظار الاستلام"
          description="A handover stays here until the receiver confirms or rejects it. / يبقى التسليم هنا حتى يؤكده المستلم أو يرفضه."
        />
      }
      columns={[
        {
          header: 'Voucher / السند',
          accessor: (v) => (
            <span className="flex flex-wrap items-center gap-2">
              <VoucherLink id={v.id} state={linkState}>
                {v.number}
              </VoucherLink>
              <Status status={v.status} />
            </span>
          ),
        },
        titleColumn<Voucher>({
          header: 'From → To / من ← إلى',
          text: names,
          name: (v) => (
            <span className="inline-flex flex-wrap items-center gap-1 break-words font-semibold text-slate-900">
              <bdi dir="auto">{v.createdBy.fullName}</bdi>
              <ArrowRight className="size-3.5 shrink-0 rtl:rotate-180" aria-label="to" />
              <bdi dir="auto">{v.toBox?.name}</bdi>
            </span>
          ),
        }),
        { header: 'Box branch / الفرع', accessor: (v) => <bdi dir="auto">{v.branch?.name}</bdi> },
        { header: 'Date / التاريخ', accessor: (v) => <bdi>{treasuryDate(v.businessDate)}</bdi> },
        {
          header: 'Amount / المبلغ',
          align: 'end',
          accessor: (v) => <Money value={v.amount} currency={v.currency} />,
        },
      ]}
      rowActionsLabel={(v) => `Actions for ${v.number}`}
      rowActions={(v) => [
        ...(canWrite && v.canDecide
          ? [
              {
                label: 'Confirm received / تأكيد الاستلام',
                icon: Check,
                tone: 'primary' as const,
                onSelect: () => decide(v, 'confirm'),
              },
              {
                label: 'Reject / رفض',
                icon: X,
                tone: 'danger' as const,
                onSelect: () => decide(v, 'reject'),
              },
            ]
          : []),
        {
          label: 'Print voucher / طباعة السند',
          icon: Printer,
          to: `/treasury/vouchers/${v.id}/print`,
          state: linkState,
        },
      ]}
    />
  );
}
export function CloseHistory({ rows, linkState }: { rows: DailyClose[]; linkState?: unknown }) {
  const columns: Column<DailyClose>[] = [
    { header: 'Date / التاريخ', accessor: (row) => <bdi>{treasuryDate(row.businessDate)}</bdi> },
    titleColumn<DailyClose>({
      header: 'Box / الصندوق',
      text: (row) => row.box.name,
      name: (row) => (
        <bdi dir="auto" className="break-words font-semibold text-slate-900">
          {row.box.name}
        </bdi>
      ),
    }),
    {
      header: 'Expected / المتوقع',
      align: 'end',
      accessor: (row) => <Money value={row.expectedBalance} currency={row.currency} />,
    },
    {
      header: 'Counted / المعدود',
      align: 'end',
      accessor: (row) => <Money value={row.countedBalance} currency={row.currency} />,
    },
    {
      header: 'Difference / الفرق',
      align: 'end',
      accessor: (row) =>
        row.adjustmentVoucherId ? (
          <VoucherLink id={row.adjustmentVoucherId} state={linkState}>
            <Money value={row.difference} currency={row.currency} />
          </VoucherLink>
        ) : (
          <Money value={row.difference} currency={row.currency} />
        ),
    },
    {
      header: 'Closed by / أقفله',
      accessor: (row) => <bdi dir="auto">{row.closedBy.fullName}</bdi>,
    },
  ];
  return (
    <Table
      framed={false}
      data={rows}
      columns={columns}
      keyExtractor={(row) => row.id}
      detail={(row) =>
        row.reason && (
          <p className="user-text text-xs text-slate-600">
            Reason / السبب: <bdi dir="auto">{row.reason}</bdi>
          </p>
        )
      }
      emptyState={
        <EmptyState
          title="No days closed in these dates / لا إقفال في هذه التواريخ"
          description="Change the From and To dates to see earlier closes. / غيّر تاريخي البداية والنهاية لعرض إقفالات أقدم."
        />
      }
    />
  );
}
export function ShortageList({
  rows,
  canWrite,
  settle,
  writeOff,
  includeSettled = false,
  linkState,
}: {
  rows: Shortage[];
  canWrite: boolean;
  settle: (row: Shortage) => void;
  writeOff?: (row: Shortage) => void;
  includeSettled?: boolean;
  linkState?: unknown;
}) {
  return (
    <Table
      framed={false}
      data={rows}
      keyExtractor={(row) => row.id}
      emptyState={
        includeSettled ? (
          <EmptyState
            title="No staff shortages / لا يوجد عجز"
            description="Nothing has been recorded for this branch. / لم يُسجّل أي عجز لهذا الفرع."
          />
        ) : (
          <EmptyState
            title="No open shortages / لا عجز مفتوح"
            description="Tick Include settled to see paid and written-off ones. / فعّل عرض المسدّد لرؤية المدفوع والمشطوب."
          />
        )
      }
      columns={[
        titleColumn<Shortage>({
          header: 'Staff / الموظف',
          text: (row) => row.user.fullName,
          name: (row) => (
            <bdi dir="auto" className="break-words font-semibold text-slate-900">
              {row.user.fullName}
            </bdi>
          ),
        }),
        { header: 'Branch / الفرع', accessor: (row) => <bdi dir="auto">{row.branch.name}</bdi> },
        {
          header: 'From / المصدر',
          accessor: (row) =>
            row.source === 'DAILY_CLOSE'
              ? 'Daily close / إقفال يومي'
              : 'Unrecovered refund / مبلغ مرتجع غير مسترد',
        },
        {
          header: 'Recorded / سُجّل',
          accessor: (row) => <bdi>{treasuryDate(businessDateOf(row.createdAt))}</bdi>,
        },
        {
          header: 'Amount / المبلغ',
          align: 'end',
          accessor: (row) => (
            <Money value={row.amount} currency={row.currency} className="text-red-700" />
          ),
        },
        {
          header: 'State / الحالة',
          accessor: (row) =>
            row.writeOff ? (
              <span className="text-slate-600">
                Written off / مشطوب · {treasuryDate(row.writeOff.businessDate)}
              </span>
            ) : row.settledVoucherId ? (
              <VoucherLink id={row.settledVoucherId} state={linkState}>
                Settled / مسدّد
              </VoucherLink>
            ) : (
              <span className="text-amber-900">Open / مفتوح</span>
            ),
        },
      ]}
      detail={(row) => (
        <div className="user-text text-xs text-slate-600">
          <p>
            <bdi dir="auto">{row.reason}</bdi>
          </p>
          {row.writeOff && (
            <p>
              Write-off reason / سبب الشطب: <bdi dir="auto">{row.writeOff.reason}</bdi>
            </p>
          )}
        </div>
      )}
      rowActionsLabel={(row) => `Actions for ${row.user.fullName}`}
      rowActions={(row) => {
        if (row.writeOff) return [];
        if (row.settledVoucherId)
          return [
            {
              label: 'Print voucher / طباعة السند',
              icon: Printer,
              to: `/treasury/vouchers/${row.settledVoucherId}/print`,
              state: linkState,
            },
          ];
        if (!canWrite) return [];
        return [
          {
            label: 'Receive settlement / قبض التسديد',
            tone: 'primary' as const,
            onSelect: () => settle(row),
          },
          ...(writeOff
            ? [{ label: 'Write off / شطب', tone: 'danger' as const, onSelect: () => writeOff(row) }]
            : []),
        ];
      }}
    />
  );
}
