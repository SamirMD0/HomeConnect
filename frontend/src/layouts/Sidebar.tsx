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
import { useOpenGroups } from './useOpenGroups';
import { Popover, PopoverContent, PopoverTrigger } from '../components/shadcn/popover';
import { UpdateChip } from '../features/updates/UpdateChip';
import { useReturnsWaitingCount } from '../features/sales-orders/hooks/useReturnsWaitingCount';
import { useUnlinkedBillsCount } from '../features/suppliers/hooks/useUnlinkedBillsCount';
import { usePrintJobsWaitingCount } from '../features/print-jobs/usePrintJobs';
import { useTreasuryBadge } from '../features/treasury/hooks';

export interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  onLogout: () => void;
}

/**
 * Primary application navigation. Two states:
 *  - expanded (272px): section headings + icons + labels + role-gated items.
 *  - rail (72px): icons only, native tooltip via the `title` attribute.
 * Width changes are a CSS transition on the shell; there's no framer-motion
 * animation of the layout, so the main content doesn't reflow every frame.
 */
export const Sidebar: React.FC<SidebarProps> = ({ collapsed, onToggle, onLogout }) => {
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
  const activeKey = findActiveItem(location.pathname, role, isSuperAdmin)?.key;
  const groups = useOpenGroups(findActiveSection(location.pathname, role, isSuperAdmin)?.id);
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
        'glass-panel m-2 rounded-2xl border text-slate-700 lg:m-3',
        'transition-[width] duration-150 ease-out motion-reduce:transition-none',
        collapsed ? 'w-[4.5rem]' : 'w-[17rem] max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:z-40 max-lg:bg-slate-100 max-lg:shadow-xl'
      )}
    >
      <div
        className={cn(
          'flex h-[4.5rem] shrink-0 items-center gap-2.5 px-4',
          collapsed && 'justify-center px-0'
        )}
      >
        <img src="/homeconnects-logo.webp" alt="" className="h-11 w-11 shrink-0 object-contain" />
        {!collapsed && (
          <>
            <p className="min-w-0 flex-1 truncate text-[17px] font-bold tracking-tight text-slate-900">Home Connect</p>
            {toggle}
          </>
        )}
      </div>

      {collapsed && <div className="flex justify-center pb-2">{toggle}</div>}

      <nav
        aria-label="Primary navigation"
        className="flex-1 space-y-1 overflow-y-auto overflow-x-hidden px-3 pb-4 pt-2 [scrollbar-width:thin]"
      >
        {NAVIGATION.map((section) => {
          const items = section.items.filter((item) => isItemVisible(item, role, isSuperAdmin));
          if (items.length === 0) return null;
          const renderItem = (item: NavigationItem) => (
            <SidebarNavItem
              key={item.key}
              item={item}
              active={item.key === activeKey}
              collapsed={collapsed}
              badge={badges[item.key]}
            />
          );
          if (section.flat) {
            return (
              <div key={section.id}>
                {collapsed && <div className="mx-2 mb-2 h-px bg-slate-300/60" aria-hidden="true" />}
                <ul className="space-y-0.5">{items.map(renderItem)}</ul>
              </div>
            );
          }
          const waiting = items.reduce((total, item) => total + (badges[item.key]?.count ?? 0), 0);
          const containsActive = items.some((item) => item.key === activeKey);
          if (collapsed) {
            return (
              <SidebarRailGroup
                key={section.id}
                section={section}
                waiting={waiting}
                containsActive={containsActive}
              >
                <ul className="space-y-0.5">
                  {items.map((item) => (
                    <SidebarNavItem
                      key={item.key}
                      item={item}
                      active={item.key === activeKey}
                      collapsed={false}
                      badge={badges[item.key]}
                    />
                  ))}
                </ul>
              </SidebarRailGroup>
            );
          }
          const open = groups.isOpen(section.id);
          return (
            <div key={section.id}>
              <SidebarGroupHeader
                section={section}
                open={open}
                waiting={open ? 0 : waiting}
                containsActive={containsActive}
                onToggle={() => groups.toggle(section.id)}
              />
              {open && <ul className="mt-0.5 space-y-0.5 ml-4 border-l border-slate-300/60 pl-1.5">{items.map(renderItem)}</ul>}
            </div>
          );
        })}
      </nav>

      {!collapsed && <UpdateChip />}
      <SidebarAccountRow collapsed={collapsed} onLogout={onLogout} />
    </aside>
  );
};

function groupLabel(section: NavigationSection, waiting: number): string {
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
  section: NavigationSection;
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
        'group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm outline-none',
        'transition-colors duration-150 motion-reduce:transition-none',
        containsActive ? 'text-slate-900' : 'text-slate-700 hover:bg-white/55 hover:text-slate-900',
        'focus-visible:ring-2 focus-visible:ring-ring/60'
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn('h-[18px] w-[18px] shrink-0', containsActive ? 'text-brand-600' : 'text-slate-500 group-hover:text-slate-700')}
      />
      <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2 text-left">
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
          open ? 'rotate-0' : '-rotate-90'
        )}
      />
    </button>
  );
};

interface SidebarRailGroupProps {
  section: NavigationSection;
  waiting: number;
  containsActive: boolean;
  children: React.ReactNode;
}

/** Collapsed rail: one icon per group; clicking it lists the group's pages. */
const SidebarRailGroup: React.FC<SidebarRailGroupProps> = ({ section, waiting, containsActive, children }) => {
  const [open, setOpen] = React.useState(false);
  const Icon = section.icon;
  const label = groupLabel(section, waiting);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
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
          <WaitingPill count={waiting} className="absolute right-1 top-0.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="w-64 p-2" onClick={() => setOpen(false)}>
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
  collapsed: boolean;
  /** Items waiting for attention, e.g. unlinked supplier bills. */
  badge?: { count: number; label: string };
}

const SidebarNavItem: React.FC<SidebarNavItemProps> = ({ item, active, collapsed, badge }) => {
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
        title={collapsed ? accessibleName : undefined}
        className={cn(
          'group relative flex items-center gap-3 rounded-lg text-sm outline-none',
          'transition-colors duration-150 motion-reduce:transition-none',
          collapsed ? 'justify-center px-0 py-2.5' : 'px-3 py-2',
          active ? 'bg-white/80 text-brand-700 shadow-sm ring-1 ring-white' : 'text-slate-700 hover:bg-white/55 hover:text-slate-900',
          'focus-visible:ring-2 focus-visible:ring-ring/60'
        )}
      >
        <Icon
          className={cn(
            'h-[18px] w-[18px] shrink-0',
            active ? 'text-brand-600' : 'text-slate-500 group-hover:text-slate-700'
          )}
        />
        {!collapsed && (
          <span className="flex min-w-0 flex-1 items-baseline justify-between gap-2">
            <span className={cn('max-w-[75%] flex-none truncate', active ? 'font-semibold' : 'font-medium')}>{visibleLabel.en}</span>
            <span
              dir="rtl"
              className={cn('min-w-0 truncate text-[11px] font-normal', active ? 'text-brand-700/80' : 'text-slate-500')}
            >
              {visibleLabel.ar}
            </span>
          </span>
        )}
        {badgeText && (
          <span
            aria-hidden="true"
            className={cn(
              'rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold leading-5 text-white',
              collapsed && 'absolute right-1 top-0.5'
            )}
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
