/**
 * Lets a page with unsaved work be asked before the app leaves it by code: the
 * page search, a notification or signing out. (Links are held by the page itself.)
 */
type Guard = (leave: () => void) => void;

let guard: Guard | null = null;
let guardsBranch = false;

/**
 * Sets the guard and returns the clean-up. The guard runs `leave` once the user agrees.
 * `branchToo` is for a page that starts empty in another branch.
 */
export function setLeaveGuard(next: Guard, branchToo = false): () => void {
  guard = next;
  guardsBranch = branchToo;
  return () => { if (guard === next) guard = null; };
}

/** Runs `leave` now, or hands it to the page that still has unsaved work. */
export function leaveSafely(leave: () => void): void {
  if (guard) guard(leave);
  else leave();
}

/** Changes the branch now, or asks first when the open page would lose what was typed. */
export function changeBranchSafely(change: () => void): void {
  if (guard && guardsBranch) guard(change);
  else change();
}
