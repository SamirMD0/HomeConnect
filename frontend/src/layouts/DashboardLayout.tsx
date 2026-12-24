import React from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { LocalStatusIndicator } from '../features/system/components/LocalStatusIndicator';
import { Sidebar } from './Sidebar';
import { PageJump } from './PageJump';
import { Menu } from 'lucide-react';
import { cn } from '../lib/cn';
import { leaveSafely } from '../lib/leave-guard';
import { readPreferences, type SetShell } from './ShellMenus';
import { UserAvatar, LockedMail, ShellActions } from './TopBarActions';
import { NotificationBell } from '../features/notifications/NotificationBell';
import { BranchScopeProvider, useBranchScope } from '../features/branches/scope/BranchScopeProvider';
import { BranchSelector } from '../features/branches/scope/BranchSelector';

export const DashboardLayout: React.FC = () => {
  const { user } = useAuth();
  return (
    <BranchScopeProvider>
      <DashboardShell key={user?.id} />
    </BranchScopeProvider>
  );
};

const DashboardShell: React.FC = () => {
  const { user, logout } = useAuth();
  const { ready: branchScopeReady } = useBranchScope();
  const navigate = useNavigate();
  const location = useLocation();
  const mainRef = React.useRef<HTMLElement>(null);
  const storageKey = 'homeconnect.shell.' + user?.id;
  const [preferences, setPreferences] = React.useState(() => readPreferences(storageKey));
  const { mode, rtl } = preferences;
  const [narrow, setNarrow] = React.useState(() => window.innerWidth < 1024);
  const [drawer, setDrawer] = React.useState(false);
  const [hovered, setHovered] = React.useState(false);
  const [focused, setFocused] = React.useState(false);
  const hover = !narrow && mode === 'hover';
  const floating = mode === 'full' || narrow;
  const noRail = floating || mode === 'hidden';
  const collapsed = !drawer && (mode === 'mini' || (hover && !hovered && !focused));

  const change: SetShell = (next) => {
    setPreferences(current => ({ ...current, ...next }));
    if (next.mode) {
      setDrawer(false);
      setHovered(false);
      setFocused(false);
    }
  };

  React.useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(preferences));
    } catch {
      // Keep the in-memory preference when browser storage is unavailable.
    }
  }, [preferences, storageKey]);

  React.useEffect(() => {
    const resize = () => setNarrow(window.innerWidth < 1024);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  React.useEffect(() => {
    mainRef.current?.scrollTo?.(0, 0);
  }, [location.pathname, narrow]);

  // A link that only changes the query (Stock Adjustment) must close the drawer too.
  React.useEffect(() => {
    setDrawer(false);
  }, [location.pathname, location.search, narrow]);

  const handleLogout = () => leaveSafely(() => {
    void logout().then(() => navigate('/login'));
  });

  return (
    <div dir={rtl ? 'rtl' : 'ltr'} onKeyDown={event => {
      if (event.key === 'Escape' && drawer) setDrawer(false);
    }} className="app-backdrop relative flex h-screen overflow-hidden bg-background font-sans text-foreground print:h-auto print:overflow-visible">
      {drawer && (
        <button type="button" tabIndex={-1} aria-label="Dismiss navigation"
          onClick={() => setDrawer(false)} className="no-print absolute inset-0 z-30 bg-slate-900/20" />
      )}
      {(!noRail || drawer) && (
        <div className={cn('no-print flex shrink-0', hover && 'w-24')}
          onMouseEnter={() => hover && setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onFocus={() => hover && setFocused(true)}
          onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
          }}>
          <Sidebar
            collapsed={collapsed}
            overlay={drawer || (hover && !collapsed)}
            preferences={preferences}
            onChangeLayout={change}
            onToggle={() => drawer ? setDrawer(false) : change({ mode: collapsed ? 'standard' : 'mini' })}
            onLogout={handleLogout}
          />
        </div>
      )}

      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden print:overflow-visible">
        <header className={cn(
          'no-print glass-panel relative z-20 mb-3 me-3 mt-3 flex min-h-[3.625rem] shrink-0 items-center justify-between gap-1 rounded-xl px-2 lg:px-4',
          noRail && 'ms-3', mode === 'full' && 'm-0 mb-3 rounded-none'
        )}>
          <div className="flex min-w-0 items-center gap-2 overflow-hidden">
            {noRail && (
              <button type="button" aria-label="Show navigation" aria-expanded={drawer}
                onClick={() => mode === 'hidden' && !narrow ? change({ mode: 'standard' }) : setDrawer(true)}
                className="rounded-lg p-2 text-slate-600 hover:bg-white">
                <Menu className="size-5" aria-hidden="true" />
              </button>
            )}
            {noRail && <img src="/homeconnects-logo.webp" alt="Home Connect" className="size-8 object-contain" />}
            <BranchSelector />
          </div>
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-2">
            <div className="hidden items-center gap-3 xl:flex">
              <LocalStatusIndicator />
              <time className="hidden whitespace-nowrap text-xs text-slate-600 2xl:block">
                {new Date().toLocaleDateString(rtl ? 'ar-LB' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
              </time>
            </div>
            <PageJump />
            <ShellActions rtl={rtl} toggle={() => change({ rtl: !rtl })} />
            <div className="rtl:[&_[role=dialog]]:left-0 rtl:[&_[role=dialog]]:right-auto">
              <NotificationBell />
            </div>
            <LockedMail />
            {/* Space for the manual Lock button; B03A adds the button and the lock. */}
            <span data-slot="lock" aria-hidden="true" className="hidden size-9 shrink-0 sm:block" />
            <UserAvatar name={user?.fullName} rtl={rtl} onLogout={handleLogout} />
          </div>
        </header>
        <main ref={mainRef} className={cn(
          'app-main glass-panel relative mb-3 me-3 min-w-0 flex-1 overflow-y-auto p-4',
          noRail && 'ms-3'
        )}>
          {branchScopeReady ? <Outlet /> : (
            <div role="status" className="flex h-40 items-center justify-center text-sm text-slate-500">
              Loading branches…
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
