import { Button, EmptyState, SkeletonTable } from '../../../components/ui';

export const LedgerLoadingState = () => (
  <div aria-label="Loading ledger" aria-busy="true"><SkeletonTable rows={6} columns={7} /></div>
);

export function LedgerErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
      <span className="font-semibold">Ledger failed to load</span>
      <span>Check the connection and try again.</span>
      <Button variant="link" onClick={onRetry}>Retry</Button>
    </div>
  );
}

/** `hidden`: finished records are left out, so an empty list may still have history. */
export function LedgerEmptyState({ filtered, hidden, onIncludeCompleted }: { filtered: boolean; hidden: boolean; onIncludeCompleted: () => void }) {
  const title = filtered ? 'No matching financial records' : hidden ? 'No open financial records' : 'No financial records';
  const description = filtered ? 'Adjust the filters to widen the ledger view.'
    : hidden ? 'Completed records are hidden.' : 'New debts, plans, and payments will appear here.';
  return (
    <div className="space-y-2 text-center">
      <EmptyState title={title} description={description} />
      {hidden && <Button variant="secondary" onClick={onIncludeCompleted}>Include completed</Button>}
    </div>
  );
}
