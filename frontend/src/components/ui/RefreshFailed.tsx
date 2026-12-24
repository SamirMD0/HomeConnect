import { RefreshCw } from 'lucide-react';
import { Button } from './Button';

/** A refresh that failed over figures already on screen: they stay, marked as possibly old. */
export function RefreshFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
      <span>Could not refresh. Showing what was loaded before.</span>
      <Button variant="secondary" size="sm" icon={<RefreshCw />} onClick={onRetry}>Retry</Button>
    </div>
  );
}
