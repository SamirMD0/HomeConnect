import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Plus, RefreshCw, Wallet } from 'lucide-react';
import { Button, buttonClasses } from '../components/ui/Button';
import { Tabs } from '../components/ui/Disclosure';
import { PageHeader } from '../components/ui/PageHeader';
import { Pagination } from '../components/ui/Pagination';
import { RefreshFailed } from '../components/ui/RefreshFailed';
import { TablePanel, TableToolbar } from '../components/ui/TableToolbar';
import { useListQuery } from '../components/ui/useListQuery';
import { isRecordGone } from '../lib/record-gone';
import { useTreasuryContext, useTreasuryQuery } from '../features/treasury/hooks';
import {
  BranchPicker,
  branchesOf,
  FundsTiles,
  groupLabels,
  groupOf,
  UnclosedDaysPanel,
  type FundsGroup,
} from '../features/treasury/FundsOverview';
import {
  BoxCards,
  CloseHistory,
  PendingHandovers,
  ShortageList,
  type BoxAction,
} from '../features/treasury/TreasuryViews';
import {
  BoxSettingsDialog,
  CloseAllDialog,
  MoneyDialog,
  type CloseAllTarget,
  type MoneyDialog as MoneyTarget,
} from '../features/treasury/TreasuryDialogs';
import { BoxStatement } from '../features/treasury/BoxStatement';
import { Loaded } from '../features/treasury/Loaded';
import { Money, Panel, State } from '../features/treasury/TreasuryUI';
import { treasuryDate } from '../features/treasury/treasury-format';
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
  Voucher,
} from '../features/treasury/types';

export function TreasuryPage() {
  const context = useTreasuryContext();
  const boxes = useTreasuryQuery<CashBox[]>('boxes');
  const [params, setParams] = useSearchParams();
  const view = context.key.join(':');
  const shownView = useRef<string>(undefined);
  // Changing branch leaves a statement whose box the new branch does not have.
  // A link that opens the page on such a box is not a change, and says so instead.
  useEffect(() => {
    if (!boxes.data) return;
    const changed = shownView.current !== undefined && shownView.current !== view;
    shownView.current = view;
    const boxId = params.get('boxId');
    if (!changed || !boxId || boxes.data.some((box) => box.id === boxId)) return;
    const next = new URLSearchParams(params);
    for (const key of ['boxId', 'branch', 'group']) next.delete(key);
    setParams(next, { replace: true });
  }, [boxes.data, view, params, setParams]);
  const noAccess = !context.allowed || context.scope?.selection?.kind === 'none';
  if (noAccess) return <State kind="no-access" />;
  if (!context.enabled || (boxes.isPending && !boxes.data)) return <State kind="loading" />;
  // A failed background refresh keeps the boxes already on screen.
  if (!boxes.data || (boxes.isError && isRecordGone(boxes.error)))
    return <State kind="error" retry={() => void boxes.refetch()} />;
  // Keyed by user and branch: changing either drops every open dialog with the old branch's box.
  return <TreasuryContent key={view} boxes={boxes.data} stale={boxes.isError} />;
}

/** Page rows of a list the server sends whole. */
function paged<T>(rows: T[], page: number, pageSize: number) {
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, totalPages);
  return { rows: rows.slice((current - 1) * pageSize, current * pageSize), totalPages, current };
}

function TreasuryContent({ boxes, stale }: { boxes: CashBox[]; stale: boolean }) {
  const context = useTreasuryContext();
  const client = useQueryClient();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const today = todayAsBusinessDate();
  const tab = params.get('tab') ?? (context.admin ? 'boxes' : 'my-cash');
  const boxId = params.get('boxId');
  const group = (['cash', 'wallet', 'bank'] as const).find(
    (value) => value === params.get('group')
  );
  const includeSettled = params.get('includeSettled') === 'true';
  const list = useListQuery({
    listKey: 'treasury',
    userId: context.user?.id,
    scope: { view: `${context.key.join(':')}:${tab}:${boxId ?? ''}:${includeSettled}` },
    defaults: { pageSize: 25 },
  });
  // An untouched date follows the shop day; only a picked one is kept.
  const monthStart = `${today.slice(0, 8)}01`;
  const from = list.query.dateFrom || monthStart;
  const to = list.query.dateTo || today;
  const setDates = (dateFrom: string, dateTo: string) =>
    list.update({
      dateFrom: dateFrom === monthStart ? '' : dateFrom,
      dateTo: dateTo === today ? '' : dateTo,
    });
  const [target, setTarget] = useState<MoneyTarget>();
  const [settings, setSettings] = useState<string | 'create'>();
  const [closeAll, setCloseAll] = useState<CloseAllTarget>();
  const pending = useTreasuryQuery<Voucher[]>(
    'handovers',
    undefined,
    tab === 'my-cash' || tab === 'handovers'
  );
  const badges = useTreasuryQuery<Badges>('badges');
  const balances = useTreasuryQuery<Balances>('reports/balances', undefined, tab === 'reports');
  const closes = useTreasuryQuery<DailyClose[]>(
    'reports/closes',
    { from, to },
    tab === 'closes' && from <= to
  );
  // Admins see how many shortages are open from any tab.
  const openShortages = useTreasuryQuery<Shortage[]>(
    'shortages',
    { includeSettled: false },
    context.admin
  );
  const shortages = useTreasuryQuery<Shortage[]>(
    'shortages',
    { includeSettled },
    tab === 'shortages' && context.admin
  );
  const branches = branchesOf(boxes);
  const branchId = branches.find((b) => b.id === params.get('branch'))?.id ?? branches[0]?.id ?? '';
  const branchBoxes = boxes.filter((b) => b.branchId === branchId);
  const custody = boxes.filter((b) => b.kind === 'CUSTODY' && b.ownerUserId === context.user?.id);
  const linkState = { back: `${location.pathname}${location.search}` };
  const refresh = () => void client.invalidateQueries({ queryKey: ['treasury'] });

  /** The address with these parts changed; the open box and group close unless named. */
  function address(patch: Record<string, string | undefined>) {
    const next = new URLSearchParams(params);
    next.delete('boxId');
    next.delete('group');
    for (const [key, value] of Object.entries(patch))
      if (value) next.set(key, value);
      else next.delete(key);
    return next;
  }
  const go = (patch: Record<string, string | undefined>, replace = false) =>
    setParams(address(patch), { replace });
  // A save whose answer was lost still shows up once its dialog is closed.
  function closeDialogs() {
    setTarget(undefined);
    setSettings(undefined);
    setCloseAll(undefined);
    refresh();
  }
  function boxAction(action: BoxAction, box: CashBox) {
    if (action === 'settings') setSettings(box.id);
    else setTarget({ action, box });
  }
  const liveTarget =
    target && 'box' in target
      ? { ...target, box: boxes.find((b) => b.id === target.box.id) ?? target.box }
      : target;
  const settingsBox = boxes.find((b) => b.id === settings);
  const selection = context.scope?.selection;
  const branchName =
    selection?.kind === 'branch'
      ? context.scope?.branches.find((b) => b.id === selection.branchId)?.name
      : undefined;
  const dialogs = (
    <>
      {liveTarget && context.canWrite && (
        <MoneyDialog
          key={`${liveTarget.action}-${'box' in liveTarget ? liveTarget.box.id : 'voucher' in liveTarget ? liveTarget.voucher.id : liveTarget.shortage.id}`}
          target={liveTarget}
          onClose={closeDialogs}
        />
      )}
      {closeAll && context.admin && context.canWrite && (
        <CloseAllDialog target={closeAll} onClose={closeDialogs} />
      )}
      {(settings === 'create' || settingsBox) && context.admin && context.canWrite && (
        <BoxSettingsDialog box={settingsBox} branchName={branchName} onClose={closeDialogs} />
      )}
    </>
  );

  if (boxId)
    return (
      <div data-treasury-screen className="min-w-0 space-y-4 text-slate-900">
        {stale && <RefreshFailed onRetry={refresh} />}
        <BoxStatement
          boxId={boxId}
          box={boxes.find((b) => b.id === boxId)}
          backTo={`/treasury?${address({ group })}`}
          from={from}
          to={to}
          page={list.query.page}
          pageSize={list.query.pageSize}
          onDates={setDates}
          onPage={list.setPage}
          onPageSize={(pageSize) => list.update({ pageSize })}
          clampPage={list.clampPage}
          onRefresh={refresh}
          linkState={linkState}
        />
      </div>
    );

  const unclosedCount =
    context.admin && badges.data
      ? (badges.data.unclosed?.length ?? 0) + (badges.data.uncounted?.length ?? 0)
      : 0;
  const counted = (label: string, count: number | undefined, unit = '') =>
    count ? `${label}\u200E (${count}${unit})` : label;
  const tabs = [
    { id: 'my-cash', label: 'My cash / عهدتي' },
    { id: 'boxes', label: counted('Boxes / الصناديق', unclosedCount, ' to do') },
    { id: 'handovers', label: counted('Handovers / التسليمات', badges.data?.pendingHandovers) },
    { id: 'closes', label: 'Daily closes / الإقفال اليومي' },
    ...(context.admin
      ? [
          {
            id: 'shortages',
            label: counted('Staff shortages / عجز الموظفين', openShortages.data?.length),
          },
        ]
      : []),
    { id: 'reports', label: 'Reports / التقارير' },
  ];
  const dateToolbar = <TableToolbar dateRange={{ from, to, onChange: setDates }} />;
  const badDates = from > to && (
    <p role="alert" className="text-sm text-red-700">
      Start date must come first / تاريخ البداية يجب أن يسبق النهاية
    </p>
  );
  const footer = (total: number, page: number, totalPages: number) =>
    total > 0 && (
      <Pagination
        currentPage={page}
        totalPages={totalPages}
        onPageChange={list.setPage}
        pageSize={list.query.pageSize}
        onPageSizeChange={(pageSize) => list.update({ pageSize })}
      />
    );
  const closeRows = paged(closes.data ?? [], list.query.page, list.query.pageSize);
  const shortageRows = paged(shortages.data ?? [], list.query.page, list.query.pageSize);
  const handovers = (
    <TablePanel>
      <h2 className="text-base font-semibold text-slate-900">
        Pending handovers / التسليمات المعلّقة
      </h2>
      <Loaded query={pending}>
        {(vouchers) => (
          <PendingHandovers
            vouchers={vouchers}
            canWrite={context.canWrite}
            linkState={linkState}
            decide={(voucher, decision) => setTarget({ action: decision, voucher })}
          />
        )}
      </Loaded>
    </TablePanel>
  );

  const panel = (
    <div className="space-y-4">
      {tab === 'boxes' && (
        <>
          {context.admin && badges.data && !(badges.isError && isRecordGone(badges.error)) && (
            <UnclosedDaysPanel
              rows={badges.data.unclosed ?? []}
              uncounted={badges.data.uncounted}
              canWrite={context.canWrite}
              onClose={(row) => {
                const box = boxes.find((b) => b.id === row.boxId);
                if (box) setTarget({ action: 'close', box, businessDate: row.businessDate });
              }}
              onCount={(id) => {
                const box = boxes.find((b) => b.id === id);
                if (box) setTarget({ action: 'open', box });
              }}
              onCloseAll={(id, through, count) => {
                const box = boxes.find((b) => b.id === id);
                if (box) setCloseAll({ box, through, count });
              }}
            />
          )}
          {!group && (
            <section aria-label="Funds by branch / الأموال حسب الفرع" className="space-y-4">
              <BranchPicker
                branches={branches}
                value={branchId}
                onChange={(id) => go({ tab, branch: id })}
              />
              {branches.length === 1 && (
                <p className="text-sm font-semibold text-slate-700">
                  <bdi dir="auto">{branches[0].name}</bdi>
                </p>
              )}
              {branches.length ? (
                <FundsTiles
                  boxes={branchBoxes}
                  onOpen={(next: FundsGroup) => go({ tab, branch: branchId, group: next })}
                />
              ) : (
                <State kind="empty" />
              )}
            </section>
          )}
          {group && (
            <section aria-labelledby="funds-group-title" className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  variant="secondary"
                  icon={<ArrowLeft className="rtl:rotate-180" />}
                  onClick={() => go({ tab, branch: branchId })}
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
                onStatement={(box) => go({ tab, branch: branchId, group, boxId: box.id })}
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
        </>
      )}
      {tab === 'my-cash' && (
        <>
          {custody.length ? (
            <BoxCards
              boxes={custody}
              admin={context.admin}
              userId={context.user?.id}
              canWrite={context.canWrite}
              onAction={boxAction}
              onStatement={(box) => go({ tab, boxId: box.id })}
            />
          ) : (
            <p className="text-sm text-slate-600">
              Your custody box appears when you first record money. / تظهر عهدتك عند تسجيل أول حركة
              نقدية.
            </p>
          )}
          {handovers}
        </>
      )}
      {tab === 'handovers' && handovers}
      {tab === 'closes' && (
        <TablePanel
          toolbar={dateToolbar}
          footer={footer(closes.data?.length ?? 0, closeRows.current, closeRows.totalPages)}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">
              Daily close history / سجل الإقفال اليومي
            </h2>
            <Button variant="secondary" onClick={() => go({ tab: 'boxes' })}>
              Choose box to close / اختر صندوقاً للإقفال
            </Button>
          </div>
          {badDates || (
            <Loaded query={closes}>
              {() => <CloseHistory rows={closeRows.rows} linkState={linkState} />}
            </Loaded>
          )}
        </TablePanel>
      )}
      {tab === 'shortages' &&
        (context.admin ? (
          <TablePanel
            toolbar={
              <TableToolbar
                actions={
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={includeSettled}
                      onChange={(e) =>
                        go({ tab, includeSettled: e.target.checked ? 'true' : undefined }, true)
                      }
                    />
                    Include settled / عرض المسدّد
                  </label>
                }
              />
            }
            footer={footer(
              shortages.data?.length ?? 0,
              shortageRows.current,
              shortageRows.totalPages
            )}
          >
            <h2 className="text-base font-semibold text-slate-900">
              Staff shortages / عجز الموظفين
            </h2>
            <Loaded query={shortages}>
              {() => (
                <ShortageList
                  rows={shortageRows.rows}
                  canWrite={context.canWrite}
                  includeSettled={includeSettled}
                  linkState={linkState}
                  settle={(shortage) => setTarget({ action: 'settle', shortage })}
                  writeOff={(shortage) => setTarget({ action: 'write-off', shortage })}
                />
              )}
            </Loaded>
          </TablePanel>
        ) : (
          <State kind="no-access" />
        ))}
      {tab === 'reports' && (
        <>
          <TablePanel toolbar={dateToolbar}>{badDates}</TablePanel>
          <Panel title="Balances by currency / الأرصدة حسب العملة">
            <Loaded query={balances}>
              {(data) => (
                <div className="grid gap-4 md:grid-cols-3">
                  <div className="rounded-lg bg-slate-50 p-4">
                    <p className="mb-2 text-sm text-slate-600">USD balances / أرصدة الدولار</p>
                    <Money value={data.nativeTotals.USD} currency="USD" />
                  </div>
                  <div className="rounded-lg bg-slate-50 p-4">
                    <p className="mb-2 text-sm text-slate-600">LBP balances / أرصدة الليرة</p>
                    <Money value={data.nativeTotals.LBP} currency="LBP" />
                  </div>
                  <div className="rounded-lg bg-brand-50 p-4">
                    <p className="mb-2 text-sm text-brand-800">
                      USD equivalent at today’s rate / ما يعادل بالدولار بسعر اليوم
                    </p>
                    {data.usdTotalAtTodaysRate ? (
                      <Money value={data.usdTotalAtTodaysRate} currency="USD" />
                    ) : (
                      <p className="text-sm text-red-800">
                        Exchange rate missing / سعر الصرف غير متوفر
                      </p>
                    )}
                    <p className="mt-2 text-xs text-slate-600">
                      <bdi>{treasuryDate(data.valuationDate)}</bdi>
                      {data.todayUsdLbpRate && (
                        <>
                          {' '}
                          · 1 USD = <bdi>{data.todayUsdLbpRate}</bdi> LBP
                        </>
                      )}
                    </p>
                  </div>
                </div>
              )}
            </Loaded>
          </Panel>
          <TreasuryMovements from={from} to={to} />
          {context.admin && <TreasuryReconciliationView from={from} to={to} linkState={linkState} />}
        </>
      )}
    </div>
  );

  const records = [
    ...(context.admin || context.user?.role === 'ACCOUNTANT'
      ? [['/treasury/expenses', 'Expenses / المصاريف']]
      : []),
    ...(context.admin
      ? [
          ['/treasury/cheques', 'Cheques / الشيكات'],
          ['/treasury/exchanges', 'Currency exchange / صرف العملات'],
          ['/reports/management-profit-loss', 'Profit and loss / الربح والخسارة'],
        ]
      : []),
  ];

  return (
    <div data-treasury-screen className="min-w-0 space-y-5 text-slate-900">
      <PageHeader
        title="Funds box / الصندوق"
        description="Cash, custody and confirmed handovers / النقد والعهدة والتسليمات المؤكدة"
        icon={<Wallet />}
        actions={
          <>
            <Button variant="secondary" icon={<RefreshCw />} onClick={refresh}>
              Refresh / تحديث
            </Button>
            {context.admin && context.canWrite && (
              <Button icon={<Plus />} onClick={() => setSettings('create')}>
                Create box / إنشاء صندوق
              </Button>
            )}
          </>
        }
      />
      {records.length > 0 && (
        <nav className="flex flex-wrap gap-2" aria-label="Treasury records / سجلات الصندوق">
          {records.map(([to_, label]) => (
            <Link key={to_} to={to_} className={buttonClasses('secondary')}>
              {label}
            </Link>
          ))}
        </nav>
      )}
      {!context.canWrite && (
        <p
          role="status"
          className="rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm text-brand-800"
        >
          All branches is read-only. Select one branch to record money. / عرض كل الفروع للقراءة فقط.
          اختر فرعاً لتسجيل حركة مالية.
        </p>
      )}
      {stale && <RefreshFailed onRetry={refresh} />}
      <Tabs
        label="Funds box views / أقسام الصندوق"
        value={tab}
        onChange={(next) => go({ tab: next })}
        tabs={tabs.map((item) => ({ ...item, content: panel }))}
      />
      {dialogs}
    </div>
  );
}
