import React from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowDownLeft, ArrowUpRight, Bell, CheckCheck, CircleAlert, CircleCheck, CircleX, HandCoins, PackageX, Printer, Receipt, Smartphone, Truck, Undo2, UserPlus, Wallet, Wrench,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { leaveSafely } from '../../lib/leave-guard';
import { BranchScopeContext } from '../branches/scope/BranchScopeProvider';
import { followRecordToBranch } from '../branches/scope/useLeaveOnBranchChange';
import { formatDateTime, formatMoney } from '../customer-financial/utils/financial-format';
import { ACTIVITY_FILTERS, type ActivityFilter, type ActivityItem, type AppNotification, type NotificationKind } from './notifications.api';
import { useActivity, useNotificationActions, useNotifications, useShopChangeWatcher } from './useNotifications';

type Tone = 'brand' | 'money' | 'warning' | 'danger' | 'neutral';
const TONES: Record<Tone, string> = {
  brand: 'bg-brand-50 text-brand-700',
  money: 'bg-emerald-50 text-emerald-700',
  warning: 'bg-amber-50 text-amber-700',
  danger: 'bg-rose-50 text-rose-700',
  neutral: 'bg-slate-100 text-slate-600',
};

const KIND_LOOK: Record<NotificationKind, { icon: React.ComponentType<{ className?: string }>; tone: Tone }> = {
  ACTION_APPLIED: { icon: CircleCheck, tone: 'money' },
  ACTION_REFUSED: { icon: CircleX, tone: 'danger' },
  ACTION_FAILED: { icon: CircleAlert, tone: 'danger' },
  RETURN_APPROVED: { icon: Undo2, tone: 'money' },
  RETURN_REJECTED: { icon: Undo2, tone: 'danger' },
  TRANSFER_RECEIVED: { icon: Truck, tone: 'money' },
  TRANSFER_CANCELLED: { icon: Truck, tone: 'warning' },
  PAYMENT_RECORDED: { icon: HandCoins, tone: 'money' },
  HANDOVER_WAITING: { icon: Wallet, tone: 'warning' },
  HANDOVER_CONFIRMED: { icon: Wallet, tone: 'money' },
  HANDOVER_REJECTED: { icon: Wallet, tone: 'danger' },
  PRINT_DONE: { icon: Printer, tone: 'money' },
  PRINT_DISMISSED: { icon: Printer, tone: 'neutral' },
  STOCK_MISSING_REPORTED: { icon: PackageX, tone: 'danger' },
  STOCK_EXCEPTION_UPDATED: { icon: PackageX, tone: 'brand' },
  NEW_PHONE: { icon: Smartphone, tone: 'brand' },
  REPAIR_CREATED: { icon: Wrench, tone: 'brand' },
  CUSTOMER_CREATED: { icon: UserPlus, tone: 'brand' },
};

const ACTIVITY_LOOK: Record<ActivityItem['kind'], { icon: React.ComponentType<{ className?: string }>; tone: Tone }> = {
  service: { icon: Wrench, tone: 'brand' },
  customer_payment: { icon: ArrowDownLeft, tone: 'money' },
  customer_debt: { icon: Receipt, tone: 'warning' },
  supplier_payment: { icon: ArrowUpRight, tone: 'neutral' },
  supplier_debt: { icon: Truck, tone: 'warning' },
  other: { icon: Receipt, tone: 'neutral' },
};

const money = (amount?: string | null, currency?: string | null) =>
  amount ? formatMoney(amount, currency === 'LBP' ? 'LBP' : 'USD') : null;

function timeAgo(value: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - Date.parse(value)) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return formatDateTime(value);
}

/**
 * The bell in the top bar (M8): one bell, two tabs. "Notifications" are things
 * addressed to me (my phone actions, my approvals, payments, handovers, print
 * requests); "Recent activity" is the shop's latest money and repair actions in
 * the branches I can see, filterable by type. It also refreshes this window's
 * balances when the shop changes from a phone.
 */
export function NotificationBell() {
  const [open, setOpen] = React.useState(false);
  const [tab, setTab] = React.useState<'mine' | 'activity'>('mine');
  const [filter, setFilter] = React.useState<ActivityFilter>('all');
  const navigate = useNavigate();
  const box = React.useRef<HTMLDivElement>(null);
  const scope = React.useContext(BranchScopeContext);
  const notifications = useNotifications(open);
  const activity = useActivity(filter, open && tab === 'activity');
  const { markRead, markAllRead } = useNotificationActions();
  useShopChangeWatcher(notifications.data?.items[0]?.id);
  const unread = notifications.data?.unread ?? 0;

  React.useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [open]);

  /**
   * Opens the page of a row. A row from another branch than the one selected switches to it first
   * (when this user can see it), or the record page would say "not found". The page that shows one
   * record leaves for its list when the branch changes, so it is told to follow this switch.
   */
  const goTo = (route: string, branchId?: string | null) => {
    setOpen(false);
    leaveSafely(() => {
      const current = scope?.selection;
      if (branchId && current?.kind === 'branch' && current.branchId !== branchId && scope?.branches.some((branch) => branch.id === branchId)) {
        // Only the customer and supplier profiles use useLeaveOnBranchChange, which clears this; any other page would leave it set.
        if (/^\/(customers|suppliers)\/[^/?]+$/.test(route.split('?')[0]!)) followRecordToBranch(branchId);
        scope.select({ kind: 'branch', branchId });
      }
      navigate(route);
    });
  };
  const openNotification = (item: AppNotification) => {
    if (!item.readAt) markRead.mutate(item.id);
    if (item.route) goTo(item.route, item.branchId);
  };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((value) => !value)}
        className={cn('relative flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300', open && 'border-brand-200 text-brand-700')}
      >
        <Bell className="h-[18px] w-[18px]" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[11px] font-bold leading-none text-white ring-2 ring-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div role="dialog" aria-label="Notifications and recent activity"
          className="absolute right-0 top-12 z-50 flex max-h-[min(36rem,calc(100vh-6rem))] w-[26rem] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center gap-1 border-b border-slate-100 px-2 pt-2" role="tablist">
            <TabButton active={tab === 'mine'} onClick={() => setTab('mine')} label="Notifications" count={unread} />
            <TabButton active={tab === 'activity'} onClick={() => setTab('activity')} label="Recent activity" />
            <div className="flex-1" />
            {tab === 'mine' && unread > 0 && (
              <button type="button" onClick={() => markAllRead.mutate()} disabled={markAllRead.isPending}
                className="mb-1 flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50">
                <CheckCheck className="h-3.5 w-3.5" /> Mark all read
              </button>
            )}
          </div>

          {tab === 'mine' ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              {notifications.isError ? <Empty text="Could not load notifications." onRetry={() => void notifications.refetch()} /> :
                !notifications.data ? <Empty text="Loading…" /> :
                notifications.data.items.length === 0 ? <Empty text="Nothing new. Your phone actions, approvals and payments show here." /> :
                <ul className="divide-y divide-slate-100">
                  {notifications.data.items.map((item) => <NotificationRow key={item.id} item={item} onOpen={() => openNotification(item)} onRead={() => markRead.mutate(item.id)} />)}
                </ul>}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex flex-wrap gap-1.5 border-b border-slate-100 px-3 py-2">
                {ACTIVITY_FILTERS.map((option) => (
                  <button key={option.value} type="button" onClick={() => setFilter(option.value)} aria-pressed={filter === option.value}
                    className={cn('rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                      filter === option.value ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50')}>
                    {option.label}
                  </button>
                ))}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {activity.isError ? <Empty text="Could not load recent activity." onRetry={() => void activity.refetch()} /> :
                  !activity.data ? <Empty text="Loading…" /> :
                  activity.data.length === 0 ? <Empty text="No recent activity of this type." /> :
                  <ul className="divide-y divide-slate-100">
                    {activity.data.map((item) => <ActivityRow key={item.id} item={item} onOpen={() => goTo(item.route, item.branchId)} />)}
                  </ul>}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TabButton({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count?: number }) {
  return (
    <button type="button" role="tab" aria-selected={active} onClick={onClick}
      className={cn('-mb-px flex items-center gap-1.5 border-b-2 px-3 pb-2 pt-1 text-sm font-semibold transition-colors',
        active ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-800')}>
      {label}
      {count ? <span className="rounded-full bg-brand-100 px-1.5 text-[11px] font-bold text-brand-700">{count}</span> : null}
    </button>
  );
}

function Empty({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="text-sm text-slate-500">{text}</p>
      {onRetry && <button type="button" onClick={onRetry} className="mt-3 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-50">Retry</button>}
    </div>
  );
}

function NotificationRow({ item, onOpen, onRead }: { item: AppNotification; onOpen: () => void; onRead: () => void }) {
  const look = KIND_LOOK[item.kind] ?? { icon: Bell, tone: 'neutral' as Tone };
  const Icon = look.icon;
  const amount = money(item.amount, item.currency);
  return (
    <li className={cn('group relative flex gap-3 px-4 py-3', !item.readAt && 'bg-brand-50/40', item.route && 'hover:bg-slate-50')}>
      <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full', TONES[look.tone])}><Icon className="h-4 w-4" /></span>
      <button type="button" onClick={onOpen} className={cn('min-w-0 flex-1 text-left', item.route ? 'cursor-pointer' : 'cursor-default')}>
        <p className={cn('user-text text-sm text-slate-900', !item.readAt && 'font-semibold')} dir="auto">{item.title}</p>
        {item.body && <p className="user-text mt-0.5 line-clamp-2 text-xs text-slate-500" dir="auto">{item.body}</p>}
        <p className="mt-1 text-[11px] text-slate-400">{timeAgo(item.createdAt)}</p>
      </button>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {amount && <strong className={cn('text-sm tabular-nums', item.kind === 'PAYMENT_RECORDED' ? 'text-emerald-700' : 'text-slate-800')}>{amount}</strong>}
        {!item.readAt && (
          <button type="button" onClick={onRead} aria-label={`Mark "${item.title}" read`} title="Mark read"
            className="mt-auto h-2.5 w-2.5 rounded-full bg-brand-600 ring-4 ring-transparent hover:ring-brand-100" />
        )}
      </div>
    </li>
  );
}

function ActivityRow({ item, onOpen }: { item: ActivityItem; onOpen: () => void }) {
  const look = ACTIVITY_LOOK[item.kind] ?? ACTIVITY_LOOK.other;
  const Icon = look.icon;
  const amount = money(item.amount, item.currency);
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50">
        <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full', TONES[look.tone])}><Icon className="h-4 w-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="user-text block truncate text-sm text-slate-900" dir="auto">{item.title}</span>
          <span className="mt-0.5 block text-[11px] text-slate-400">{[item.actor, item.branchName, timeAgo(item.occurredAt)].filter(Boolean).join(' · ')}</span>
        </span>
        {amount && <strong className={cn('shrink-0 text-sm tabular-nums', item.kind === 'customer_payment' ? 'text-emerald-700' : 'text-slate-800')}>{amount}</strong>}
      </button>
    </li>
  );
}
