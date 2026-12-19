import React from 'react';
import { Store } from 'lucide-react';
import { Skeleton } from '../../../components/ui/Skeleton';
import { useBranchStockSummary } from '../../inventory/hooks/useInventory';

const number = new Intl.NumberFormat('en-US');

/** How many products and units each branch holds, for the branches in view. */
export const ProductBranchTotals: React.FC = () => {
  const summary = useBranchStockSummary();
  if (summary.isError || summary.data?.length === 0) return null;
  return (
    <section aria-label="Products in each branch / المنتجات في كل فرع" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="flex items-center gap-2 text-xs font-medium text-slate-500">
        <Store className="h-4 w-4 text-brand-600" aria-hidden="true" />In stock by branch / المخزون حسب الفرع
      </h2>
      {summary.data
        ? <ul className="mt-2 flex flex-wrap gap-x-8 gap-y-3">
            {summary.data.map((branch) => <li key={branch.branchId} className="min-w-0">
              <span className="block truncate text-sm font-semibold text-slate-700" dir="auto">{branch.name}</span>
              <span className="block text-sm tabular-nums text-slate-600">
                <strong className="text-lg text-slate-900">{number.format(branch.products)}</strong> products · {number.format(branch.units)} units
              </span>
            </li>)}
          </ul>
        : <Skeleton className="mt-2 h-10 w-64" />}
    </section>
  );
};
