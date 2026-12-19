import React from 'react';
import { AlertTriangle, CircleOff, PackageCheck, PackageX } from 'lucide-react';
import { useStockBranch } from '../../inventory/components/BranchStock';
import type { Product, ProductStockStatus } from '../types/product.types';

const config = {
  NOT_TRACKED: { label: 'Not tracked', icon: CircleOff, style: 'bg-slate-100 text-slate-700' },
  NOT_COUNTED: { label: 'Not counted', icon: CircleOff, style: 'bg-slate-100 text-slate-700' },
  OUT_OF_STOCK: { label: 'Out of stock', icon: PackageX, style: 'bg-red-50 text-red-700 ring-red-200' },
  LOW_STOCK: { label: 'Low stock', icon: AlertTriangle, style: 'bg-amber-50 text-amber-800 ring-amber-200' },
  IN_STOCK: { label: 'In stock', icon: PackageCheck, style: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
} as const;

export const ProductStockBadge: React.FC<{ status: ProductStockStatus }> = ({ status }) => {
  const item = config[status]; const Icon = item.icon;
  return <span className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ring-1 ring-inset ${item.style}`}><Icon className="h-3.5 w-3.5" />{item.label}</span>;
};

export function ProductBalances({ product }: { product: Product }) {
  const { branchId } = useStockBranch();
  const { stock, stockStatus } = product;
  if (!product.trackStock) return <span>-</span>;
  const quantity = branchId || !stock ? product.stockQuantity : stock.branches.reduce((n, row) => n + row.quantity, 0);
  return <div className="flex flex-wrap gap-x-2 text-xs tabular-nums text-slate-600">
    <span>{branchId ? 'Branch' : 'Branches'} <b>{stockStatus === 'NOT_COUNTED' ? '-' : quantity}</b></span>
    {stock?.unassigned !== undefined && <span>Unassigned <b>{stock.unassigned}</b></span>}
    {stock && <span>Total <b>{stock.total}</b></span>}
    {!!stock?.inTransit && <span className="text-blue-700">{stock.inTransit} in transit</span>}
  </div>;
}
