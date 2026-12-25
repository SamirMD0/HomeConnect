import { useContext } from 'react';
import axios from 'axios';
import { Link } from 'react-router-dom';
import { PackageCheck } from 'lucide-react';
import { Button, buttonClasses } from '../../../components/ui';
import { BranchScopeContext } from '../../branches/scope/BranchScopeProvider';
import type { StockView } from '../types/inventory.types';
import { useProductStockByPlace } from '../warehouses/places';

export function useStockBranch() {
  const scope = useContext(BranchScopeContext);
  return { ...scope, canWrite: scope?.selection?.kind === 'branch' && Boolean(scope.selectedBranch?.isActive), branchId: scope?.selectedBranch?.id };
}

export function StockScopeNote() {
  const scope = useStockBranch();
  return <p role="status" className="rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm text-brand-900">
    {scope.canWrite ? <>Stock changes apply to <bdi className="font-semibold">{scope.selectedBranch?.name}</bdi></> : 'Choose one branch to change stock. All branches is for viewing.'}
  </p>;
}

export const stockErrorMessage = (error: unknown) => axios.isAxiosError(error)
  ? error.response?.status === 403 || error.response?.status === 404 ? 'No access or record unavailable. Choose an allowed branch or ask an administrator.'
    : error.response?.data?.error?.message ?? 'Unable to load or save stock. Try again.'
  : 'Unable to load or save stock. Try again.';

export function StockError({ error }: { error: unknown }) {
  return <p role="alert" dir="auto" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{stockErrorMessage(error)}</p>;
}

/** With a product, each branch that has a warehouse also shows where its total is. */
export function BranchStockBreakdown({ stock, productId }: { stock: StockView; productId?: string }) {
  const places = useProductStockByPlace(productId);
  const placesOf = (branchId: string) => places.data?.branches?.find(row => row.branchId === branchId && row.warehouses.length > 0);
  return <section aria-label="Stock by branch" className="overflow-hidden rounded-lg border border-slate-200 bg-white">
    <h3 className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">Stock by branch</h3>
    <dl className="divide-y divide-slate-100 text-sm">
      {stock.branches.map(row => {
        const split = placesOf(row.branchId);
        return <div key={row.branchId} className="px-4 py-2.5">
          <div className="flex items-center justify-between gap-4"><dt className="min-w-0"><bdi>{row.name}</bdi>{!row.isActive && <span className="ms-2 text-xs text-slate-500">Inactive</span>}{!row.openedAt && <span className="ms-2 text-xs text-amber-800">Needs branch count</span>}</dt><dd className="shrink-0 font-semibold tabular-nums">{row.quantity}</dd></div>
          {split && <dd><dl aria-label={`Places in ${row.name}`} className="mt-1 space-y-1 border-s-2 border-slate-200 ps-3 text-xs text-slate-600">
            {[{ id: '', name: 'Shop floor', quantity: split.shopFloor }, ...split.warehouses].map(place => <div key={place.id} className="flex justify-between gap-4"><dt className="min-w-0 break-words"><bdi>{place.name}</bdi></dt><dd className="shrink-0 tabular-nums">{place.quantity}</dd></div>)}
          </dl></dd>}
        </div>;
      })}
      {!stock.branches.length && <p className="px-4 py-3 text-slate-500">No branch balances</p>}
      {stock.unassigned !== undefined && <div className="flex justify-between gap-4 bg-amber-50 px-4 py-2.5"><dt>Unassigned</dt><dd className="font-semibold tabular-nums">{stock.unassigned}</dd></div>}
      {stock.inTransit !== undefined && <div className="flex justify-between gap-4 px-4 py-2.5 text-slate-600"><dt>In transit (outside on-hand)</dt><dd className="font-semibold tabular-nums">{stock.inTransit}</dd></div>}
      <div className="flex justify-between gap-4 bg-slate-50 px-4 py-3 font-bold"><dt>Total on hand</dt><dd className="tabular-nums">{stock.total}</dd></div>
    </dl>
    {places.isError && !places.data && <div role="alert" className="flex flex-wrap items-center gap-2 border-t border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800"><span>Could not load the places of this product.</span><Button size="sm" variant="secondary" onClick={() => void places.refetch()}>Retry</Button></div>}
    {(stock.unassigned ?? 0) > 0 && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><span>Place the old stock before opening another branch count.</span><Link className={buttonClasses('secondary', 'sm')} to="/inventory/place-stock"><PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />Place stock</Link></div>}
  </section>;
}
