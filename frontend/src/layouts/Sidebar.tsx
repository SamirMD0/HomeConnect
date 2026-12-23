import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { cn } from '../lib/cn';
import { useAuth } from '../hooks/useAuth';
import {
  NAVIGATION,
  findActiveItem,
  findActiveSection,
  isItemVisible,
  type NavigationItem,
  type NavigationSection,
} from './navigation';
import { ShellMenus, type SetShell, type ShellPreferences } from './ShellMenus';
import { useOpenGroups } from './useOpenGroups';
import { Popover, PopoverContent, PopoverTrigger } from '../components/shadcn/popover';
import { UpdateChip } from '../features/updates/UpdateChip';
import { useReturnsWaitingCount } from '../features/sales-orders/hooks/useReturnsWaitingCount';
import { useUnlinkedBillsCount } from '../features/suppliers/hooks/useUnlinkedBillsCount';
import { usePrintJobsWaitingCount } from '../features/print-jobs/usePrintJobs';
import { useTreasuryBadge } from '../features/treasury/hooks';

export interface SidebarProps {
  preferences?: ShellPreferences;
  onChangeLayout?: SetShell;
  overlay?: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onLogout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed, onToggle, onLogout, preferences = { mode: 'standard', rtl: false }, onChangeLayout = () => {}, overlay,
}) => {
  const { user } = useAuth();
  const location = useLocation();
  const role = user?.role;
  const isSuperAdmin = !!user?.isSuperAdmin;
  const unlinkedBills = useUnlinkedBillsCount();
  const returnsWaiting = useReturnsWaitingCount();
  const treasuryBadge = useTreasuryBadge();
  const printRequests = usePrintJobsWaitingCount();
  const badges: Partial<Record<string, { count: number; label: string }>> = {
    suppliers: { count: unlinkedBills, label: `unlinked bill${unlinkedBills === 1 ? '' : 's'}` },
    returns: { count: returnsWaiting, label: `return${returnsWaiting === 1 ? '' : 's'} waiting` },
    'print-requests': { count: printRequests, label: `phone print request${printRequests === 1 ? '' : 's'} waiting` },
    treasury: { count: treasuryBadge, label: 'pending handovers and unclosed days / تسليمات معلقة وأيام غير مقفلة' },
  };
  const address = location.pathname + location.search;
  const activeItem = findActiveItem(address, role, isSuperAdmin);
  const activeKey = activeItem?.key;
  const groups = useOpenGroups(findActiveSection(address, role, isSuperAdmin)?.id, user?.id, address, activeItem?.subgroup);
  const nav = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    nav.current?.querySelector('[aria-current="page"], [data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [address, collapsed, groups.isOpen]);
  const toggleLabel = collapsed ? 'Expand navigation' : 'Collapse navigation';
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  const toggle = (
    <button
      type="button"
      onClick={onToggle}
      aria-label={toggleLabel}
      aria-expanded={!collapsed}
      title={toggleLabel}
      className={cn(
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500',
        'transition-colors hover:bg-white/60 hover:text-slate-800',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60'
      )}
    >
      <ToggleIcon className="h-[18px] w-[18px]" aria-hidden="true" />
    </button>
  );

  return (
    <aside
      className={cn(
        'no-print relative z-20 flex shrink-0 flex-col overflow-hidden',
        'glass-panel m-2 rounded-xl border text-slate-700 lg:m-3',
        'transition-[width] duration-150 ease-out motion-reduce:transition-none',
        collapsed ? 'w-[4.5rem]' : 'w-[15.125rem]',
        overlay && 'absolute inset-y-0 start-0 z-40 bg-slate-100 shadow-xl'
      )}
    >
      <div
        className={cn(
          'flex h-16 shrink-0 items-center gap-2 px-3',
          collapsed && 'h-24 flex-col justify-center gap-1 px-0'
        )}
      >
        <img src="/homeconnects-logo.webp" alt="" className="h-10 w-10 shrink-0 object-contain" />
        {!collapsed && <p className="min-w-0 flex-1 truncate text-[15px] font-bold tracking-tight text-slate-900">Home Connect</p>}
        {toggle}
      </div>

      <nav
        ref={nav}
        aria-label="Primary navigation"
        className="flex-1 space-y-1 overflow-y-auto overflow-x-hidden px-3 pb-4 pt-2 [scrollbar-width:thin]"
      >
        {!collapsed && <p className="px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">{preferences.rtl ? 'الرئيسية' : 'Main'}</p>}
        {NAVIGATION.map((section) => {
          const items = section.items.filter((item) => isItemVisible(item, role, isSuperAdmin));
          if (!items.length) return null;
          const waiting = items.reduce((total, item) => total + (badges[item.key]?.count ?? 0), 0);
          const containsActive = items.some((item) => item.key === activeKey);
          const open = groups.isOpen(section.id);
          const link = (item: NavigationItem) => (
            <SidebarNavItem key={item.key} item={item} active={item.key === activeKey} badge={badges[item.key]} />
          );
          const links = (
            <ul className={cn('space-y-0.5', !collapsed && 'ms-4 mt-0.5 border-s border-slate-300/60 ps-1.5')}>
              {items.map((item) => {
                const sub = section.subgroups?.find((entry) => entry.id === item.subgroup);
                if (!sub) return link(item);
                const nested = items.filter((entry) => entry.subgroup === sub.id);
                if (nested[0] !== item) return null;
                const subOpen = groups.isOpen(sub.id);
                return (
                  <li key={sub.id}>
                    <SidebarGroupHeader section={sub} open={subOpen}
                      waiting={subOpen ? 0 : nested.reduce((total, entry) => total + (badges[entry.key]?.count ?? 0), 0)}
                      containsActive={activeItem?.subgroup === sub.id} onToggle={() => groups.toggle(sub.id)} />
                    {subOpen && <ul className="ms-2 mt-0.5 space-y-0.5 border-s border-slate-300/60 ps-1 [&_a]:gap-2 [&_a]:px-2">{nested.map(link)}</ul>}
                  </li>
                );
              })}
            </ul>
          );
          return (
            <React.Fragment key={section.id}>
              {collapsed ? (
                <SidebarRailGroup section={section} waiting={waiting} containsActive={containsActive} rtl={preferences.rtl}>
                  {links}
                </SidebarRailGroup>
              ) : (
                <div>
                  <SidebarGroupHeader section={section} open={open} waiting={open ? 0 : waiting}
                    containsActive={containsActive} onToggle={() => groups.toggle(section.id)} />
                  {open && links}
                </div>
              )}
              {section.id === 'dashboards' && (
                <>
                  <ShellMenus collapsed={collapsed} {...preferences} change={onChangeLayout} />
                  <div className="mx-2 my-2 border-t border-slate-300/60" />
                </>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {!collapsed && <UpdateChip />}
      <SidebarAccountRow collapsed={collapsed} onLogout={onLogout} />
    </aside>
  );
};

function groupLabel(section: Pick<NavigationSection, 'heading'>, waiting: number): string {
  return `${section.heading.en} / ${section.heading.ar}${waiting > 0 ? `, ${waiting} waiting` : ''}`;
}

function WaitingPill({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      aria-hidden="true"
      className={cn('rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold leading-5 text-white', className)}
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

interface SidebarGroupHeaderProps {
  section: Pick<NavigationSection, 'heading' | 'icon'>;
  open: boolean;
  /** Total waiting count of the group's items; shown only while closed. */
  waiting: number;
  containsActive: boolean;
  onToggle: () => void;
}

const SidebarGroupHeader: React.FC<SidebarGroupHeaderProps> = ({ section, open, waiting, containsActive, onToggle }) => {
  const Icon = section.icon;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={groupLabel(section, waiting)}
      className={cn(
        'group flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm outline-none',
        'transition-colors duration-150 motion-reduce:transition-none',
        containsActive ? 'bg-white/80 text-brand-700 shadow-sm' : 'text-slate-700 hover:bg-white/55 hover:text-slate-900',
        'focus-visible:ring-2 focus-visible:ring-ring/60'
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn('h-[18px] w-[18px] shrink-0', containsActive ? 'text-brand-600' : 'text-slate-500 group-hover:text-slate-700')}
      />
      <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2 text-start">
        <span className="max-w-[75%] flex-none truncate font-semibold">{section.heading.en}</span>
        <span dir="rtl" className="min-w-0 truncate text-[11px] font-normal text-slate-500">
          {section.heading.ar}
        </span>
      </span>
      <WaitingPill count={waiting} />
      <ChevronDown
        aria-hidden="true"
        className={cn(
          'h-4 w-4 shrink-0 text-slate-400 transition-transform duration-150 motion-reduce:transition-none',
          open ? 'rotate-0' : '-rotate-90 rtl:rotate-90'
        )}
      />
    </button>
  );
};

interface SidebarRailGroupProps {
  section: NavigationSection;
  waiting: number;
  containsActive: boolean;
  rtl: boolean;
  children: React.ReactNode;
}

/** Collapsed rail: one icon per group; clicking it lists the group's pages. */
const SidebarRailGroup: React.FC<SidebarRailGroupProps> = ({ section, waiting, containsActive, rtl, children }) => {
  const [open, setOpen] = React.useState(false);
  const Icon = section.icon;
  const label = groupLabel(section, waiting);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-active={containsActive}
          aria-label={label}
          title={label}
          className={cn(
            'group relative flex w-full items-center justify-center rounded-lg py-2.5 outline-none',
            'transition-colors duration-150 motion-reduce:transition-none',
            containsActive ? 'bg-white/80 shadow-sm ring-1 ring-white' : 'hover:bg-white/55',
            'focus-visible:ring-2 focus-visible:ring-ring/60'
          )}
        >
          <Icon
            aria-hidden="true"
            className={cn('h-[18px] w-[18px]', containsActive ? 'text-brand-600' : 'text-slate-500 group-hover:text-slate-700')}
          />
          <WaitingPill count={waiting} className="absolute end-1 top-0.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent side={rtl ? 'left' : 'right'} dir={rtl ? 'rtl' : 'ltr'} align="start" className="max-h-[85vh] w-64 overflow-auto p-2"
        onClick={(event) => { if ((event.target as Element).closest('a')) setOpen(false); }}>
        <p className="mb-1.5 flex items-baseline justify-between px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">
          <span>{section.heading.en}</span>
          <span dir="rtl" className="normal-case tracking-normal">{section.heading.ar}</span>
        </p>
        {children}
      </PopoverContent>
    </Popover>
  );
};

interface SidebarNavItemProps {
  item: NavigationItem;
  active: boolean;
  /** Items waiting for attention, e.g. unlinked supplier bills. */
  badge?: { count: number; label: string };
}

const SidebarNavItem: React.FC<SidebarNavItemProps> = ({ item, active, badge }) => {
  const Icon = item.icon;
  const visibleLabel = item.shortLabel ?? item.label;
  const badgeCount = badge?.count ?? 0;
  const badgeText = badgeCount > 0 ? `${badgeCount > 99 ? '99+' : badgeCount}` : '';
  const accessibleName = `${item.label.en} / ${item.label.ar}${badgeCount > 0 ? `, ${badgeCount} ${badge!.label}` : ''}`;
  return (
    <li>
      <Link
        to={item.path}
        aria-current={active ? 'page' : undefined}
        aria-label={accessibleName}
        title={accessibleName}
        className={cn(
          'group relative flex items-center gap-3 rounded-lg text-sm outline-none',
          'transition-colors duration-150 motion-reduce:transition-none',
          'px-2.5 py-1.5',
          active ? 'bg-brand-100/80 text-brand-700 ring-1 ring-brand-200/60' : 'text-slate-700 hover:bg-white/55 hover:text-slate-900',
          'focus-visible:ring-2 focus-visible:ring-ring/60'
        )}
      >
        <Icon
          className={cn(
            'h-[18px] w-[18px] shrink-0',
            active ? 'text-brand-600' : 'text-slate-500 group-hover:text-slate-700'
          )}
        />
        <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
          <span className={cn('max-w-[85%] flex-none truncate', active ? 'font-semibold' : 'font-medium')}>{visibleLabel.en}</span>
          <span
            dir="rtl"
            className={cn('min-w-0 truncate text-[11px] font-normal', active ? 'text-brand-700/80' : 'text-slate-500')}
          >
            {visibleLabel.ar}
          </span>
        </span>
        {badgeText && (
          <span
            aria-hidden="true"
            className="rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold leading-5 text-white"
          >
            {badgeText}
          </span>
        )}
      </Link>
    </li>
  );
};

interface SidebarAccountRowProps {
  collapsed: boolean;
  onLogout: () => void;
}

const SidebarAccountRow: React.FC<SidebarAccountRowProps> = ({ collapsed, onLogout }) => {
  const { user } = useAuth();
  const initial = user?.fullName?.charAt(0)?.toUpperCase() ?? '?';
  const signOutClasses = cn(
    'flex shrink-0 items-center justify-center rounded-lg text-slate-500',
    'transition-colors duration-150 motion-reduce:transition-none',
    'hover:bg-red-50 hover:text-red-600',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60'
  );
  return (
    <div className="shrink-0 border-t border-white/60 p-3">
      <div className={cn('flex items-center gap-2.5', collapsed && 'justify-center')}>
        <div
          aria-hidden="true"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-500/15 text-sm font-bold text-brand-700"
        >
          {initial}
        </div>
        {!collapsed && (
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-sm font-semibold text-slate-900">{user?.fullName}</p>
            <p className="truncate text-xs capitalize text-slate-500">
              {user?.role?.toLowerCase()} · v{__APP_VERSION__}
            </p>
          </div>
        )}
        {!collapsed && (
          <button type="button" onClick={onLogout} aria-label="Sign out" title="Sign out" className={cn(signOutClasses, 'h-8 w-8')}>
            <LogOut className="h-4 w-4" />
          </button>
        )}
      </div>
      {collapsed && (
        <button type="button" onClick={onLogout} aria-label="Sign out" title="Sign out" className={cn(signOutClasses, 'mt-2 h-9 w-full')}>
          <LogOut className="h-4 w-4" />
        </button>
      )}
    </div>
  );
};
