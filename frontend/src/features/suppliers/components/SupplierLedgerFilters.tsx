import React from 'react';
import { Supplier, SupplierLedgerFilters as FilterValues, SupplierTransactionType } from '../types/supplier.types';
import { supplierTransactionTypeLabels } from '../utils/supplier-labels';

interface Props {
  filters: FilterValues;
  suppliers: Supplier[];
  onChange: (changes: Partial<FilterValues>) => void;
  onClear: () => void;
  /** The bills and payments registers have their type fixed. */
  showType?: boolean;
}

const field = 'mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-normal';

/** The fields under the ledger's Filter button; search and dates sit in the toolbar. */
export const SupplierLedgerFilters: React.FC<Props> = ({ filters, suppliers, onChange, onClear, showType = true }) => (
  <div className="space-y-3 p-1" role="group" aria-label="Supplier ledger filters">
    <label className="block text-xs font-semibold text-slate-600">
      Supplier / المورّد
      <select value={filters.supplierId ?? ''} onChange={(event) => onChange({ supplierId: event.target.value || undefined })} className={field}>
        <option value="">All / الكل</option>
        {suppliers.map((supplier) => (
          <option key={supplier.id} value={supplier.id}>{supplier.name} - {supplier.phone}</option>
        ))}
      </select>
    </label>
    {showType && (
      <label className="block text-xs font-semibold text-slate-600">
        Type / النوع
        <select value={filters.type ?? ''} onChange={(event) => onChange({ type: (event.target.value || undefined) as SupplierTransactionType | undefined })} className={field}>
          <option value="">All / الكل</option>
          {Object.entries(supplierTransactionTypeLabels).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
    )}
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={Boolean(filters.includeRemoved)} onChange={(event) => onChange({ includeRemoved: event.target.checked })} />
      Include removed / إظهار المحذوف
    </label>
    <button type="button" onClick={onClear} className="w-full rounded-md border px-3 py-2 text-sm font-semibold hover:bg-slate-50">
      Clear filters / مسح الفلاتر
    </button>
  </div>
);
