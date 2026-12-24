/**
 * Lets a page with unsaved work be asked before the app leaves it by code: the
 * page search, a notification or signing out. (Links are held by the page itself.)
 */
type Guard = (leave: () => void) => void;

let guard: Guard | null = null;

/** Sets the guard and returns the clean-up. The guard runs `leave` once the user agrees. */
export function setLeaveGuard(next: Guard): () => void {
  guard = next;
  return () => { if (guard === next) guard = null; };
}

/** Runs `leave` now, or hands it to the page that still has unsaved work. */
export function leaveSafely(leave: () => void): void {
  if (guard) guard(leave);
  else leave();
}
