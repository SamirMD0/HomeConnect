import { NativeBalances } from '../../treasury/NativeBalances';
import React from 'react';
import { Link } from 'react-router-dom';
import { Supplier } from '../types/supplier.types';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { SupplierStatusBadge } from './SupplierStatusBadge';
import {
  BRANCH_COLUMN_LABEL,
  BranchBadge,
  useShowBranchColumn,
} from '../../branches/scope/branch-ui';
export const SupplierTable: React.FC<{
  items: Supplier[];
  canMutate: boolean;
  onEdit: (s: Supplier) => void;
  onArchive: (s: Supplier) => void;
  onRestore: (s: Supplier) => void;
}> = ({ items, canMutate, onEdit, onArchive, onRestore }) => {
  const showBranch = useShowBranchColumn();
  return (
    <>
      <div className="space-y-3 md:hidden">
        {items.map((s) => (
          <article key={s.id} className="rounded-lg border bg-white p-4 shadow-sm">
            <div className="flex justify-between gap-3">
              <div>
                <Link
                  to={`/suppliers/${s.id}`}
                  className="user-text font-semibold text-slate-900"
                  dir="auto"
                >
                  {s.name}
                </Link>
                <p className="text-sm text-slate-500">{s.phone}</p>
                <p className="user-text text-sm text-slate-500" dir="auto">
                  {s.companyName}
                </p>
              </div>
              <SupplierStatusBadge active={s.isActive} />
            </div>
            <p className="mt-3 text-xl font-bold tabular-nums">
              {formatMoney(s.balance)} <span className="text-xs font-normal">USD book / دفتري</span>
            </p>
            <NativeBalances value={s.balanceByCurrency} />
            {canMutate && (
              <div className="mt-3 flex gap-2 border-t pt-3">
                <button onClick={() => onEdit(s)} className="rounded border px-3 py-2 text-sm">
                  Edit / تعديل
                </button>
                <button
                  onClick={() => (s.isActive ? onArchive(s) : onRestore(s))}
                  className="rounded border px-3 py-2 text-sm"
                >
                  {s.isActive ? 'Archive / أرشفة' : 'Restore / استعادة'}
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
      <div className="hidden overflow-x-auto rounded-lg border bg-white md:block">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-100 text-left text-xs text-slate-700 font-semibold">
            <tr>
              <th className="px-4 py-3">Supplier / المورّد</th>
              {showBranch && <th className="px-4 py-3">{BRANCH_COLUMN_LABEL}</th>}
              <th className="px-4 py-3">Company / الشركة</th>
              <th className="px-4 py-3">Phone / الهاتف</th>
              <th className="px-4 py-3 text-right">Balance / الرصيد</th>
              <th className="px-4 py-3">Status / الحالة</th>
              <th className="px-4 py-3 text-right">Actions / الإجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {items.map((s) => (
              <tr key={s.id}>
                <td className="px-4 py-3">
                  <Link
                    to={`/suppliers/${s.id}`}
                    className="user-text font-semibold text-emerald-700"
                    dir="auto"
                  >
                    {s.name}
                  </Link>
                </td>
                {showBranch && (
                  <td className="px-4 py-3">
                    <BranchBadge branchId={s.branchId} />
                  </td>
                )}
                <td className="user-text px-4 py-3" dir="auto">
                  {s.companyName || '—'}
                </td>
                <td className="px-4 py-3">{s.phone}</td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums">
                  {formatMoney(s.balance)}
                  <div className="mt-1">
                    <NativeBalances value={s.balanceByCurrency} />
                  </div>
                </td>
                <td className="px-4 py-3">
                  <SupplierStatusBadge active={s.isActive} />
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="inline-flex gap-2">
                    <Link to={`/suppliers/${s.id}`} className="rounded border px-3 py-2">
                      View / عرض
                    </Link>
                    {canMutate && (
                      <>
                        <button onClick={() => onEdit(s)} className="rounded border px-3 py-2">
                          Edit / تعديل
                        </button>
                        <button
                          onClick={() => (s.isActive ? onArchive(s) : onRestore(s))}
                          className="rounded border px-3 py-2"
                        >
                          {s.isActive ? 'Archive / أرشفة' : 'Restore / استعادة'}
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
};
