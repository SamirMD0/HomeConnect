import { Button } from '../../components/ui/Button';
import { kindLabels, treasuryDate } from './treasury-format';
import { Money, Panel, State, Status, VoucherLink, tableClass } from './TreasuryUI';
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
}: {
  vouchers: Voucher[];
  canWrite: boolean;
  decide: (voucher: Voucher, decision: 'confirm' | 'reject') => void;
}) {
  return (
    <Panel title="Pending handovers / التسليمات المعلّقة">
      {!vouchers.length ? (
        <State kind="empty" />
      ) : (
        <ul className="divide-y divide-slate-100">
          {vouchers.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <VoucherLink id={v.id}>{v.number}</VoucherLink>
                  <Status status={v.status} />
                </div>
                <p className="break-words text-sm text-slate-700">
                  <bdi dir="auto">{v.createdBy.fullName}</bdi> →{' '}
                  <bdi dir="auto">{v.toBox?.name}</bdi>
                </p>
                <p className="text-xs text-slate-500">{treasuryDate(v.businessDate)}</p>
              </div>
              <Money value={v.amount} currency={v.currency} />
              <div className="flex flex-wrap gap-2">
                {canWrite && v.canDecide && (
                  <>
                    <Button onClick={() => decide(v, 'confirm')}>
                      Confirm received / تأكيد الاستلام
                    </Button>
                    <Button variant="secondary" onClick={() => decide(v, 'reject')}>
                      Reject / رفض
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
export function CloseHistory({ rows }: { rows: DailyClose[] }) {
  return !rows.length ? (
    <State kind="empty" />
  ) : (
    <div className="overflow-x-auto">
      <table className={tableClass}>
        <caption className="sr-only">Daily close history / سجل الإقفال</caption>
        <thead>
          <tr>
            {[
              'Date / التاريخ',
              'Box / الصندوق',
              'Expected / المتوقع',
              'Counted / المعدود',
              'Difference / الفرق',
              'Closed by / أقفله',
              'Reason / السبب',
            ].map((v) => (
              <th key={v}>{v}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                <bdi>{treasuryDate(row.businessDate)}</bdi>
              </td>
              <td>
                <bdi dir="auto">{row.box.name}</bdi>
              </td>
              <td>
                <Money value={row.expectedBalance} currency={row.currency} />
              </td>
              <td>
                <Money value={row.countedBalance} currency={row.currency} />
              </td>
              <td>
                {row.adjustmentVoucherId ? (
                  <VoucherLink id={row.adjustmentVoucherId}>
                    <Money value={row.difference} currency={row.currency} />
                  </VoucherLink>
                ) : (
                  <Money value={row.difference} currency={row.currency} />
                )}
              </td>
              <td>
                <bdi dir="auto">{row.closedBy.fullName}</bdi>
              </td>
              <td className="min-w-48">
                <bdi dir="auto">{row.reason ?? '—'}</bdi>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function ShortageList({
  rows,
  canWrite,
  settle,
  writeOff,
}: {
  rows: Shortage[];
  canWrite: boolean;
  settle: (row: Shortage) => void;
  writeOff?: (row: Shortage) => void;
}) {
  return !rows.length ? (
    <State kind="empty" />
  ) : (
    <ul className="divide-y divide-slate-100">
      {rows.map((row) => (
        <li key={row.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
          <div className="min-w-0">
            <p className="font-semibold">
              <bdi dir="auto">{row.user.fullName}</bdi> · <bdi dir="auto">{row.branch.name}</bdi>
            </p>
            <p className="mt-1 text-sm text-slate-600">
              <bdi dir="auto">{row.reason}</bdi>
            </p>
            <p className="text-xs text-slate-500">
              {row.source === 'DAILY_CLOSE'
                ? 'Daily close / إقفال يومي'
                : 'Unrecovered refund / مبلغ مرتجع غير مسترد'}{' '}
              · {treasuryDate(row.createdAt)}
            </p>
          </div>
          <Money value={row.amount} currency={row.currency} className="text-red-700" />
          {row.writeOff ? (
            <div className="text-sm text-slate-600">
              <p className="font-semibold">
                Written off / مشطوب · {treasuryDate(row.writeOff.businessDate)}
              </p>
              <p dir="auto">{row.writeOff.reason}</p>
            </div>
          ) : row.settledVoucherId ? (
            <VoucherLink id={row.settledVoucherId}>Settled / مسدّد</VoucherLink>
          ) : (
            canWrite && (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => settle(row)}>Receive settlement / قبض التسديد</Button>
                {writeOff && (
                  <Button variant="ghost" onClick={() => writeOff(row)}>
                    Write off / شطب
                  </Button>
                )}
              </div>
            )
          )}
        </li>
      ))}
    </ul>
  );
}
