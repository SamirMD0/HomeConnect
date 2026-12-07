import React from 'react';
import { useNavigate } from 'react-router-dom';
import { BranchScopeContext } from './BranchScopeProvider';
import type { BranchSelection } from './branch-scope-store';

function same(a: BranchSelection, b: BranchSelection): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== 'branch' || (b.kind === 'branch' && a.branchId === b.branchId);
}

/** A branch switch the page itself asked for (e.g. after moving the record there). */
let followedBranchId: string | null = null;

/**
 * Call just before switching the header branch to follow a record that was
 * moved to that branch, so its page stays open instead of leaving.
 */
export function followRecordToBranch(branchId: string): void {
  followedBranchId = branchId;
}

/**
 * For pages that show one record (a customer, a supplier…): when the user picks
 * another branch in the header, the record usually does not belong to it, so
 * staying would only show a "not found" error. Leave for the list page, which
 * then shows the newly selected branch.
 *
 * Returns true while leaving, so the page can render nothing instead of an
 * error for the one frame before the navigation lands.
 */
export function useLeaveOnBranchChange(listPath: string): boolean {
  // Optional: without a provider (single-branch setups, tests) nothing ever switches.
  const selection = React.useContext(BranchScopeContext)?.selection ?? null;
  const navigate = useNavigate();
  const base = React.useRef<BranchSelection | null>(null);
  if (base.current === null && selection) base.current = selection;

  let changed = Boolean(base.current && selection && !same(base.current, selection));
  if (changed && selection?.kind === 'branch' && selection.branchId === followedBranchId) {
    // The page followed its own record to the new branch: stay, and treat it as the new base.
    base.current = selection;
    followedBranchId = null;
    changed = false;
  }

  React.useEffect(() => {
    if (changed) navigate(listPath, { replace: true });
  }, [changed, listPath, navigate]);

  return changed;
}
