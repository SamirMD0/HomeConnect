import React, { useContext, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, CircleOff, PackageCheck, PackageX } from 'lucide-react';
import { Button } from '../../../components/ui';
import { AuthContext } from '../../../context/AuthContext';
import { useStockBranch } from '../../inventory/components/BranchStock';
import type { Product, ProductStockStatus } from '../types/product.types';

const config = {
  NOT_TRACKED: { label: 'Not tracked', icon: CircleOff, style: 'bg-slate-100 text-slate-700' },
  NOT_COUNTED: { label: 'Not counted', icon: CircleOff, style: 'bg-slate-100 text-slate-700' },
  OUT_OF_STOCK: { label: 'Out of stock', icon: PackageX, style: 'bg-red-50 text-red-700 ring-red-200' },
  LOW_STOCK: { label: 'Low stock', icon: AlertTriangle, style: 'bg-amber-50 text-amber-800 ring-amber-200' },
  IN_STOCK: { label: 'In stock', icon: PackageCheck, style: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
} as const;

export const stockStatusLabel = (status: ProductStockStatus) => config[status].label;

export const ProductStockBadge: React.FC<{ status: ProductStockStatus }> = ({ status }) => {
  const item = config[status]; const Icon = item.icon;
  return <span className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ring-1 ring-inset ${item.style}`}><Icon className="h-3.5 w-3.5" />{item.label}</span>;
};

/** Branches shown before the rest go behind a button. */
export const VISIBLE_BRANCH_ROWS = 4;

/**
 * Every branch this user may see, with its quantity: zeros muted, the selected
 * branch emphasised, then the total. Admins also see stock that is in no branch
 * and stock in transit when there is some.
 */
export function ProductBalances({ product, lead }: { product: Product; lead?: React.ReactNode }) {
  const { branchId } = useStockBranch();
  const user = useContext(AuthContext)?.user;
  const [expanded, setExpanded] = useState(false);
  const { stock, stockStatus } = product;
  if (!product.trackStock) return <div className="flex items-center gap-2">{lead}<span>-</span></div>;
  const total = stockStatus === 'NOT_COUNTED' ? '–' : (stock ? stock.total : product.stockQuantity);
  const head = (
    <div className="mb-1 flex flex-nowrap items-center gap-x-2">
      <span className="shrink-0 text-xs tabular-nums text-slate-600">Total <b className="text-slate-900">{total}</b></span>
      {lead}
    </div>
  );
  if (!stock) return head;
  const admin = user?.role === 'ADMIN';
  const ordered = [...stock.branches].sort(
    (a, b) => Number(b.branchId === branchId) - Number(a.branchId === branchId)
  );
  const shown = expanded ? ordered : ordered.slice(0, VISIBLE_BRANCH_ROWS);
  const hidden = ordered.length - shown.length;
  const cell = 'flex min-w-0 items-baseline justify-between gap-1.5';
  return (
    <div className="min-w-[9rem] max-w-[15rem] text-xs">
      {head}
      <dl className={`grid gap-x-3 gap-y-0.5 tabular-nums ${ordered.some((row) => row.name.length > 9) ? 'grid-cols-1' : 'grid-cols-2'}`}>
        {shown.map((row) => {
          const counted = Boolean(row.openedAt);
          const current = row.branchId === branchId;
          return (
            <div key={row.branchId} className={cell}>
              <dt dir="auto" title={row.name} className={`break-words ${current ? 'font-semibold text-brand-700' : 'text-slate-600'}`}>{row.name}</dt>
              <dd
                title={counted ? undefined : 'Not counted yet'}
                className={!counted ? 'text-slate-400' : current ? 'font-bold text-brand-700' : row.quantity === 0 ? 'text-slate-400' : 'font-semibold text-slate-800'}
              >
                {counted ? row.quantity : '–'}
              </dd>
            </div>
          );
        })}
        {admin && !!stock.unassigned && stock.unassigned > 0 && (
          <div className={cell}><dt className="break-words text-amber-800">No branch</dt><dd className="font-semibold text-amber-800" title="Not in a branch">{stock.unassigned}</dd></div>
        )}
        {admin && !!stock.inTransit && stock.inTransit > 0 && (
          <div className={cell}><dt className="break-words text-blue-700">In transit</dt><dd className="font-semibold text-blue-700">{stock.inTransit}</dd></div>
        )}
      </dl>
      {ordered.length > VISIBLE_BRANCH_ROWS && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-1 !h-6 !px-2"
          icon={expanded ? <ChevronUp /> : <ChevronDown />}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? 'Show fewer' : `${hidden} more`}
        </Button>
      )}
    </div>
  );
}
