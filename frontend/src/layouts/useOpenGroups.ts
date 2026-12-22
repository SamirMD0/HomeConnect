import { useCallback, useEffect, useState } from 'react';

export const OPEN_GROUPS_KEY = 'homeconnect.sidebar.openGroups';

/** Parses the stored list of open sidebar groups; anything malformed means "none". */
export function readOpenGroups(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

function loadStored(key: string): string[] {
  try {
    return readOpenGroups(window.localStorage.getItem(key));
  } catch {
    return [];
  }
}

/** Returns the same array when nothing is new, so React can skip the update. */
function addMissing(open: string[], ids: (string | undefined)[]): string[] {
  const missing = ids.filter((id): id is string => !!id && !open.includes(id));
  return missing.length ? [...open, ...missing] : open;
}

/**
 * Which sidebar dropdowns are open. Remembered per user. Arriving on a page
 * opens the group holding it, so the active link is visible; the user can
 * still close that group by hand.
 */
export function useOpenGroups(activeSectionId?: string, userId?: string, pathname?: string, activeSubgroupId?: string) {
  const key = OPEN_GROUPS_KEY + '.' + userId;
  const [open, setOpen] = useState<string[]>(() => addMissing(loadStored(key), [activeSectionId, activeSubgroupId]));

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(open));
    } catch {
      /* storage unavailable */
    }
  }, [key, open]);

  // Navigating into a group opens it (and keeps it open afterwards).
  useEffect(() => {
    setOpen((current) => addMissing(current, [activeSectionId, activeSubgroupId]));
  }, [activeSectionId, activeSubgroupId, pathname]);

  const isOpen = useCallback((id: string) => open.includes(id), [open]);

  const toggle = useCallback(
    (id: string) => setOpen((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id])),
    []
  );

  return { isOpen, toggle };
}
