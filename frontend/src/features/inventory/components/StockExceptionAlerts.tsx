import { unitsText } from '../utils/units';
import { Link } from 'react-router-dom';
import { PackageX } from 'lucide-react';
import { buttonClasses } from '../../../components/ui';
import { useStockExceptionSummary } from '../hooks/useStockExceptions';

/**
 * Admin dashboard tile: open Missing entries. Red once any is older than seven
 * days; quiet (nothing shown) when nothing is missing.
 */
export function StockExceptionAlerts() {
  const query = useStockExceptionSummary();
  if (!query.data || query.data.openMissing === 0) return null;
  const { openMissing, openMissingUnits, overdueMissing, overdueDays } = query.data;
  const overdue = overdueMissing > 0;
  return (
    <nav aria-label="Stock exceptions" className="flex flex-wrap gap-3">
      <Link
        to={overdue ? `/inventory/stock-exceptions?tab=MISSING&age=${overdueDays}` : '/inventory/stock-exceptions?tab=MISSING'}
        className={`${buttonClasses('secondary')} !h-auto min-h-11 gap-3 py-2 ${overdue ? '!border-red-300 !bg-red-50 !text-red-900' : ''}`}
      >
        <PackageX className={`h-4 w-4 ${overdue ? 'text-red-700' : 'text-slate-500'}`} aria-hidden="true" />
        <span className="rounded-md bg-white px-2 py-1 tabular-nums ring-1 ring-slate-200">{openMissing}</span>
        Missing – to check ({unitsText(openMissingUnits)})
        {overdue && <span className="text-red-700">· {overdueMissing} older than {overdueDays} days</span>}
      </Link>
    </nav>
  );
}
