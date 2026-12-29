import { RefreshCw } from 'lucide-react';
import { Button } from './Button';

/** A refresh that failed over figures already on screen: they stay, marked as possibly old. */
export function RefreshFailed({ onRetry, englishOnly = false }: {
  onRetry: () => void;
  /** Product and inventory screens are read in English. */
  englishOnly?: boolean;
}) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
      <span>
        Could not refresh. Showing what was loaded before.
        {!englishOnly && <span lang="ar" dir="rtl" className="block">تعذّر التحديث. المعروض هو ما حُمّل سابقاً.</span>}
      </span>
      <Button variant="secondary" size="sm" icon={<RefreshCw />} onClick={onRetry}>{englishOnly ? 'Retry' : 'Retry / أعد المحاولة'}</Button>
    </div>
  );
}
