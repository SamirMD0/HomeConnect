import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { setLeaveGuard } from '../../lib/leave-guard';

/**
 * Asks before the app throws unsaved work away. The router here cannot block a
 * navigation itself, so a link's click is held, and the page search, notifications
 * and signing out ask through the leave guard; the browser's own Back is not covered.
 * `ask` is for a button of the page itself that would drop what was typed.
 */
export function useLeaveWarning(active: boolean, onLeft?: () => void, branchToo = false) {
  const navigate = useNavigate();
  const [held, setHeld] = useState<{ leave: () => void } | null>(null);
  useEffect(() => active ? setLeaveGuard((leave) => setHeld({ leave }), branchToo) : undefined, [active, branchToo]);
  useEffect(() => {
    if (!active) return;
    const hold = (event: MouseEvent) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const link = (event.target as Element).closest?.('a[href]');
      const href = link?.getAttribute('href') ?? '';
      if (link?.getAttribute('target') === '_blank' || !(href.startsWith('/') || href.startsWith('#/'))) return;
      event.preventDefault();
      event.stopPropagation();
      const to = href.replace(/^#/, '');
      setHeld({ leave: () => navigate(to) });
    };
    document.addEventListener('click', hold, true);
    return () => document.removeEventListener('click', hold, true);
  }, [active, navigate]);
  return {
    asking: held !== null,
    ask: (leave: () => void) => (active ? setHeld({ leave }) : leave()),
    cancel: () => setHeld(null),
    confirm: () => { held?.leave(); setHeld(null); onLeft?.(); },
  };
}
