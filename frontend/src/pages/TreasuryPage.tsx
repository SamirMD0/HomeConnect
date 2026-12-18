import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Wallet, RefreshCw, Plus, ArrowLeft } from 'lucide-react';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import {
  useTreasuryContext,
  useTreasuryMutation,
  useTreasuryQuery,
} from '../features/treasury/hooks';
import {
  BranchPicker,
  branchesOf,
  FundsTiles,
  groupLabels,
  groupOf,
  UnclosedDaysPanel,
  type FundsGroup,
} from '../features/treasury/FundsOverview';
import { normalizeFinancialError } from '../features/customer-financial/utils/financial-form-errors';
import {
  BoxCards,
  CloseHistory,
  PendingHandovers,
  ShortageList,
  type BoxAction,
} from '../features/treasury/TreasuryViews';
import {
  BoxSettingsDialog,
  MoneyDialog,
  type MoneyDialog as MoneyTarget,
} from '../features/treasury/TreasuryDialogs';
import {
  Field,
  fieldClass,
  Money,
  Panel,
  State,
  tableClass,
  VoucherLink,
} from '../features/treasury/TreasuryUI';
import { treasuryDate, typeLabels } from '../features/treasury/treasury-format';
import {
  TreasuryMovements,
  TreasuryReconciliationView,
} from '../features/treasury/TreasuryReports';
import { todayAsBusinessDate } from '../features/customer-financial/utils/business-date';
import type {
  Badges,
  Balances,
  CashBox,
  DailyClose,
  Shortage,
  Statement,
  Voucher,
} from '../features/treasury/types';

export function TreasuryPage() {
  const context = useTreasuryContext();
  const [params, setParams] = useSearchParams();
  const today = todayAsBusinessDate();
  const tab = params.get('tab') ?? (context.admin ? 'boxes' : 'my-cash');
  const boxId = params.get('boxId');
  const group = (['cash', 'wallet', 'bank'] as const).find(
    (value) => value === params.get('group')
  );
  const [closeAll, setCloseAll] = useState<{
    boxId: string;
    boxName: string;
    through: string;
    count: number;
  }>();
  const [closeAllError, setCloseAllError] = useState('');
  const closeDays = useTreasuryMutation();
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [page, setPage] = useState(1);
  const [target, setTarget] = useState<MoneyTarget>();
  const [settings, setSettings] = useState<CashBox | 'create'>();
  const [includeSettled, setIncludeSettled] = useState(params.get('includeSettled') === 'true');
  const boxes = useTreasuryQuery<CashBox[]>('boxes');
  const pending = useTreasuryQuery<Voucher[]>(
    'handovers',
    undefined,
    tab === 'my-cash' || tab === 'handovers'
  );
  const badges = useTreasuryQuery<Badges>('badges');
  const balances = useTreasuryQuery<Balances>('reports/balances', undefined, tab === 'reports');
  const closes = useTreasuryQuery<DailyClose[]>('reports/closes', { from, to }, tab === 'closes');
  const shortages = useTreasuryQuery<Shortage[]>(
    'shortages',
    { includeSettled },
    tab === 'shortages' && context.admin
  );
  const statement = useTreasuryQuery<Statement>(
    `boxes/${boxId}/statement`,
    { from, to, page, pageSize: 25 },
    !!boxId
  );
  const branches = branchesOf(boxes.data ?? []);
  const branchId = branches.find((b) => b.id === params.get('branch'))?.id ?? branches[0]?.id ?? '';
  const branchBoxes = (boxes.data ?? []).filter((b) => b.branchId === branchId);
  const scopeKey = context.key.join(':');
  useEffect(() => {
    setTarget(undefined);
    setSettings(undefined);
    setPage(1);
  }, [scopeKey]);
  function boxAction(action: BoxAction, box: CashBox) {
    if (action === 'settings') setSettings(box);
    else setTarget({ action, box });
  }
  function navigate(next: string) {
    setParams({ tab: next });
    setPage(1);
  }
  const state =
    !context.allowed || context.scope?.selection?.kind === 'none'
      ? 'no-access'
      : !context.enabled || boxes.isPending
        ? 'loading'
        : boxes.isError
          ? 'error'
          : null;
  if (state)
    return (
      <State kind={state} retry={state === 'error' ? () => void boxes.refetch() : undefined} />
    );
  const tabs = [
    ['boxes', 'Boxes / الصناديق'],
    ['my-cash', 'My cash / عهدتي'],
    ['handovers', 'Handovers / التسليمات'],
    ['closes', 'Daily closes / الإقفال اليومي'],
    ...(context.admin ? [['shortages', 'Staff shortages / عجز الموظفين']] : []),
    ['reports', 'Reports / التقارير'],
  ];
  return (
    <div
      data-treasury-screen
      className="min-w-0 space-y-6 text-slate-900 [&_button]:max-w-full [&_button]:h-auto [&_button]:min-h-9 [&_button]:whitespace-normal [&_button]:py-2"
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-bold tracking-tight">
            <Wallet className="h-7 w-7 text-brand-600" aria-hidden="true" />
            Funds box <span className="text-slate-500">/</span> الصندوق
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Cash, custody and confirmed handovers / النقد والعهدة والتسليمات المؤكدة
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            icon={<RefreshCw />}
            onClick={() => {
              void boxes.refetch();
              void badges.refetch();
              void pending.refetch();
              void balances.refetch();
            }}
          >
            Refresh / تحديث
          </Button>
          {context.admin && context.canWrite && (
            <Button icon={<Plus />} onClick={() => setSettings('create')}>
              Create box / إنشاء صندوق
            </Button>
          )}
        </div>
      </header>
      <nav className="flex flex-wrap gap-3" aria-label="Treasury records / سجلات الصندوق">
        {(context.admin || context.user?.role === 'ACCOUNTANT') && (
          <Link
            className="inline-flex min-h-11 items-center rounded-lg border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700"
            to="/treasury/expenses"
          >
            Expenses / المصاريف
          </Link>
        )}
        {context.admin && (
          <>
            <Link
              className="inline-flex min-h-11 items-center rounded-lg border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700"
              to="/treasury/cheques"
            >
              Cheques / الشيكات
            </Link>
            <Link
              className="inline-flex min-h-11 items-center rounded-lg border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700"
              to="/treasury/exchanges"
            >
              Currency exchange / صرف العملات
            </Link>
            <Link
              className="inline-flex min-h-11 items-center rounded-lg border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700"
              to="/reports/management-profit-loss"
            >
              Profit and loss / الربح والخسارة
            </Link>
          </>
        )}
      </nav>
      {!context.canWrite && (
        <p
          role="status"
          className="rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm text-brand-800"
        >
          All branches is read-only. Select one branch to record money. / عرض كل الفروع للقراءة فقط.
          اختر فرعاً لتسجيل حركة مالية.
        </p>
      )}
      <nav
        aria-label="Funds box views / أقسام الصندوق"
        className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
      >
        {tabs.map(([key, label]) => (
          <Button
            key={key}
            variant={tab === key && !boxId ? 'primary' : 'ghost'}
            aria-current={tab === key && !boxId ? 'page' : undefined}
            onClick={() => navigate(key)}
          >
            {label}
            {key === 'handovers' && !badges.isError && !!badges.data?.pendingHandovers && (
              <span className="rounded bg-white/80 px-1.5 text-brand-800">
                {badges.data.pendingHandovers}
              </span>
            )}
          </Button>
        ))}
      </nav>
      {(boxId || tab === 'closes' || tab === 'reports') && (
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <Field label="From / من">
              <input
                type="date"
                className={fieldClass}
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setPage(1);
                }}
              />
            </Field>
          </div>
          <div>
            <Field label="To / إلى">
              <input
                type="date"
                className={fieldClass}
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setPage(1);
                }}
              />
            </Field>
          </div>
          {from > to && (
            <p role="alert" className="text-sm text-red-700">
              Start date must come first / تاريخ البداية يجب أن يسبق النهاية
            </p>
          )}
        </div>
      )}
      {boxId ? (
        <Panel
          title={statement.data?.box.name ?? 'Box statement / كشف الصندوق'}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                const back: Record<string, string> = { tab };
                const branchParam = params.get('branch');
                const groupParam = params.get('group');
                if (branchParam) back.branch = branchParam;
                if (groupParam) back.group = groupParam;
                setParams(back);
                setPage(1);
              }}
            >
              Back / رجوع
            </Button>
          }
        >
          {statement.isPending ? (
            <State kind="loading" />
          ) : statement.isError ? (
            <State kind="error" retry={() => void statement.refetch()} />
          ) : (
            statement.data && (
              <>
                <div className="mb-4 flex flex-wrap gap-6 text-sm">
                  <p>
                    Opening / الافتتاح:{' '}
                    <Money
                      value={statement.data.openingBalance}
                      currency={statement.data.box.currency}
                    />
                  </p>
                  <p>
                    Closing / الختام:{' '}
                    <Money
                      value={statement.data.closingBalance}
                      currency={statement.data.box.currency}
                    />
                  </p>
                </div>
                {!statement.data.entries.length ? (
                  <State kind="empty" />
                ) : (
                  <div className="overflow-x-auto">
                    <table className={tableClass}>
                      <thead>
                        <tr>
                          {[
                            'Date / التاريخ',
                            'Voucher / السند',
                            'Type / النوع',
                            'Movement / الحركة',
                            'Running balance / الرصيد الجاري',
                            'Recorded by / المسجّل',
                            'Reason / السبب',
                          ].map((label) => (
                            <th key={label}>{label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {statement.data.entries.map((row) => (
                          <tr key={row.id}>
                            <td>
                              <bdi>{treasuryDate(row.businessDate)}</bdi>
                            </td>
                            <td>
                              {row.voucher.canView === false ? (
                                <span>{row.voucher.number}</span>
                              ) : (
                                <VoucherLink id={row.voucher.id}>{row.voucher.number}</VoucherLink>
                              )}
                            </td>
                            <td>{typeLabels[row.voucher.type]}</td>
                            <td>
                              <Money
                                value={row.amount}
                                currency={statement.data.box.currency}
                                className={!row.amount.startsWith('-') ? 'text-emerald-800' : ''}
                              />
                            </td>
                            <td>
                              <Money
                                value={row.runningBalance}
                                currency={statement.data.box.currency}
                              />
                            </td>
                            <td>
                              <bdi dir="auto">{row.voucher.createdBy.fullName}</bdi>
                            </td>
                            <td>
                              <bdi dir="auto">{row.voucher.reason ?? '—'}</bdi>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-sm text-slate-600">
                    {statement.data.total} entries / حركة · Page / صفحة {page}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      disabled={page === 1}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      Previous / السابق
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={page * 25 >= statement.data.total}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next / التالي
                    </Button>
                  </div>
                </div>
              </>
            )
          )}
        </Panel>
      ) : (
        <>
          {tab === 'reports' && (
            <Panel title="Balances by currency / الأرصدة حسب العملة">
              {balances.isPending ? (
                <State kind="loading" />
              ) : balances.isError ? (
                <State kind="error" retry={() => void balances.refetch()} />
              ) : (
                balances.data && (
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="rounded-lg bg-slate-50 p-4">
                      <p className="mb-2 text-sm text-slate-600">USD balances / أرصدة الدولار</p>
                      <Money value={balances.data.nativeTotals.USD} currency="USD" />
                    </div>
                    <div className="rounded-lg bg-slate-50 p-4">
                      <p className="mb-2 text-sm text-slate-600">LBP balances / أرصدة الليرة</p>
                      <Money value={balances.data.nativeTotals.LBP} currency="LBP" />
                    </div>
                    <div className="rounded-lg bg-brand-50 p-4">
                      <p className="mb-2 text-sm text-brand-800">
                        USD equivalent at today’s rate / ما يعادل بالدولار بسعر اليوم
                      </p>
                      {balances.data.usdTotalAtTodaysRate ? (
                        <Money value={balances.data.usdTotalAtTodaysRate} currency="USD" />
                      ) : (
                        <p className="text-sm text-red-800">
                          Exchange rate missing / سعر الصرف غير متوفر
                        </p>
                      )}
                      <p className="mt-2 text-xs text-slate-600">
                        <bdi>{treasuryDate(balances.data.valuationDate)}</bdi>
                        {balances.data.todayUsdLbpRate && (
                          <>
                            {' '}
                            · 1 USD = <bdi>{balances.data.todayUsdLbpRate}</bdi> LBP
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                )
              )}
            </Panel>
          )}
          {tab === 'boxes' && context.admin && !badges.isError && badges.data && (
            <UnclosedDaysPanel
              key={scopeKey}
              rows={badges.data.unclosed ?? []}
              uncounted={badges.data.uncounted}
              canWrite={context.canWrite}
              onClose={(row) => {
                const box = boxes.data?.find((b) => b.id === row.boxId);
                if (box) setTarget({ action: 'close', box, businessDate: row.businessDate });
              }}
              onCount={(id) => {
                const box = boxes.data?.find((b) => b.id === id);
                if (box) setTarget({ action: 'open', box });
              }}
              onCloseAll={(id, through, count) => {
                setCloseAllError('');
                setCloseAll({
                  boxId: id,
                  through,
                  count,
                  boxName: boxes.data?.find((b) => b.id === id)?.name ?? '',
                });
              }}
            />
          )}
          {tab === 'boxes' && !group && (
            <section aria-label="Funds by branch / الأموال حسب الفرع" className="space-y-4">
              <BranchPicker
                branches={branches}
                value={branchId}
                onChange={(id) => setParams({ tab, branch: id })}
              />
              {branches.length === 1 && (
                <p className="text-sm font-semibold text-slate-700">
                  <bdi dir="auto">{branches[0].name}</bdi>
                </p>
              )}
              {branches.length ? (
                <FundsTiles
                  boxes={branchBoxes}
                  onOpen={(next: FundsGroup) => setParams({ tab, branch: branchId, group: next })}
                />
              ) : (
                <State kind="empty" />
              )}
            </section>
          )}
          {tab === 'boxes' && group && (
            <section aria-labelledby="funds-group-title" className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="secondary"
                  icon={<ArrowLeft />}
                  onClick={() => setParams({ tab, branch: branchId })}
                >
                  All funds / كل الأموال
                </Button>
                <h2 id="funds-group-title" className="text-lg font-semibold text-slate-900">
                  <bdi dir="auto">{branches.find((b) => b.id === branchId)?.name}</bdi> ·{' '}
                  {groupLabels[group].title}
                </h2>
              </div>
              <p className="text-sm text-slate-600">{groupLabels[group].help}</p>
              <BoxCards
                boxes={branchBoxes.filter((b) => groupOf(b) === group)}
                admin={context.admin}
                userId={context.user?.id}
                canWrite={context.canWrite}
                onAction={boxAction}
                onStatement={(box) => {
                  setParams({ tab, branch: branchId, group, boxId: box.id });
                  setPage(1);
                }}
              />
              {group === 'cash' && (
                <p className="text-xs text-slate-500">
                  Deposits from the customer import are old money, already in your counted cash, so
                  they do not add to any box. / ودائع استيراد الزبائن أموال قديمة موجودة أصلاً في
                  النقد المعدود، فلا تُضاف إلى أي صندوق.
                </p>
              )}
            </section>
          )}
          {tab === 'my-cash' && (
            <>
              <BoxCards
                boxes={(boxes.data ?? []).filter(
                  (b) => b.kind === 'CUSTODY' && b.ownerUserId === context.user?.id
                )}
                admin={context.admin}
                userId={context.user?.id}
                canWrite={context.canWrite}
                onAction={boxAction}
                onStatement={(box) => {
                  setParams({ tab, boxId: box.id });
                  setPage(1);
                }}
              />
              {tab === 'my-cash' &&
                !(boxes.data ?? []).some(
                  (b) => b.kind === 'CUSTODY' && b.ownerUserId === context.user?.id
                ) && (
                  <p className="text-sm text-slate-600">
                    Your custody box appears when you first record money. / تظهر عهدتك عند تسجيل أول
                    حركة نقدية.
                  </p>
                )}
            </>
          )}
          {(tab === 'my-cash' || tab === 'handovers') &&
            (pending.isPending ? (
              <State kind="loading" />
            ) : pending.isError ? (
              <State kind="error" retry={() => void pending.refetch()} />
            ) : (
              <PendingHandovers
                vouchers={pending.data ?? []}
                canWrite={context.canWrite}
                decide={(voucher, decision) => setTarget({ action: decision, voucher })}
              />
            ))}
          {tab === 'closes' && (
            <Panel
              title="Daily close history / سجل الإقفال اليومي"
              action={
                <Button variant="secondary" onClick={() => navigate('boxes')}>
                  Choose box to close / اختر صندوقاً للإقفال
                </Button>
              }
            >
              {closes.isPending ? (
                <State kind="loading" />
              ) : closes.isError ? (
                <State kind="error" retry={() => void closes.refetch()} />
              ) : (
                <CloseHistory rows={closes.data ?? []} />
              )}
            </Panel>
          )}
          {tab === 'shortages' &&
            (context.admin ? (
              <Panel
                title="Staff shortages / عجز الموظفين"
                action={
                  <label className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={includeSettled}
                      onChange={(e) => setIncludeSettled(e.target.checked)}
                    />
                    Include settled / عرض المسدّد
                  </label>
                }
              >
                {shortages.isPending ? (
                  <State kind="loading" />
                ) : shortages.isError ? (
                  <State kind="error" retry={() => void shortages.refetch()} />
                ) : (
                  <ShortageList
                    rows={shortages.data ?? []}
                    canWrite={context.canWrite}
                    settle={(shortage) => setTarget({ action: 'settle', shortage })}
                    writeOff={(shortage) => setTarget({ action: 'write-off', shortage })}
                  />
                )}
              </Panel>
            ) : (
              <State kind="no-access" />
            ))}
          {tab === 'reports' && (
            <>
              <TreasuryMovements from={from} to={to} />
              {context.admin && <TreasuryReconciliationView from={from} to={to} />}
            </>
          )}
        </>
      )}
      {target && context.canWrite && (
        <MoneyDialog
          key={`${scopeKey}-${target.action}-${'box' in target ? target.box.id : 'voucher' in target ? target.voucher.id : target.shortage.id}`}
          target={target}
          onClose={() => setTarget(undefined)}
        />
      )}
      {closeAll && context.admin && context.canWrite && (
        <Modal
          isOpen
          onClose={() => {
            if (!closeDays.isPending) setCloseAll(undefined);
          }}
          title={`Close ${closeAll.count === 1 ? '1 day' : `${closeAll.count} days`}? / إقفال الأيام؟`}
          description={closeAll.boxName}
        >
          <div className="space-y-4 text-sm">
            <p>
              Every unclosed day of this box up to <bdi>{treasuryDate(closeAll.through)}</bdi> is
              closed with the cash counted as the app expected. Use this only if the money matched
              on each of those days. / تُقفل كل الأيام على أن النقد طابق المتوقع.
            </p>
            {closeAllError && (
              <p
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800"
              >
                {closeAllError}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="secondary"
                disabled={closeDays.isPending}
                onClick={() => setCloseAll(undefined)}
              >
                Cancel / إلغاء
              </Button>
              <Button
                isLoading={closeDays.isPending}
                onClick={async () => {
                  try {
                    await closeDays.mutateAsync({
                      path: `boxes/${closeAll.boxId}/close-days`,
                      body: { through: closeAll.through },
                    });
                    setCloseAll(undefined);
                  } catch (e) {
                    setCloseAllError(normalizeFinancialError(e).message);
                  }
                }}
              >
                Close {closeAll.count === 1 ? '1 day' : `${closeAll.count} days`} / إقفال
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {settings && context.admin && context.canWrite && (
        <BoxSettingsDialog
          box={settings === 'create' ? undefined : settings}
          onClose={() => setSettings(undefined)}
        />
      )}
    </div>
  );
}
