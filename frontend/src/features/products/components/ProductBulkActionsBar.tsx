import React from 'react';
import { Archive, Printer, Trash2, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MAX_LABEL_SELECTION } from '../utils/label-selection';
import { useRolloutMode } from '../../pricing-card/hooks/useRolloutMode';

/** Admin-only bulk archive (active list) or delete (archived list). */
export interface ProductBulkManage {
  archived: boolean;
  /** Products matching the current filters, across all pages. */
  totalMatching?: number;
  /** True when the selection means every matching product, not only the ticked ones. */
  allMatching: boolean;
  onSelectAllMatching: () => void;
  onSelectPageOnly: () => void;
  onAction: () => void;
}

interface ProductBulkActionsBarProps {
  selectedIds: string[];
  /** Ids on the page in view, used to tell the user their selection spans pages. */
  visibleIds: string[];
  onClear: () => void;
  manage?: ProductBulkManage;
}

/**
 * Appears only while a selection exists. It is `.no-print` because it is app
 * chrome, and sticky because a selection built across several pages is easy to
 * lose track of.
 */
export const ProductBulkActionsBar: React.FC<ProductBulkActionsBarProps> = ({ selectedIds, visibleIds, onClear, manage }) => {
  const rollout = useRolloutMode();
  if (!selectedIds.length) return null;

  const visible = new Set(visibleIds);
  const offPage = selectedIds.filter((id) => !visible.has(id)).length;
  const printable = selectedIds.slice(0, MAX_LABEL_SELECTION);
  const dropped = selectedIds.length - printable.length;
  const allMatching = Boolean(manage?.allMatching && manage.totalMatching);
  const pageSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
  const total = manage?.totalMatching ?? 0;
  const canWidenToAll = Boolean(manage && !allMatching && pageSelected && total > selectedIds.length);
  const actionCount = allMatching ? total : selectedIds.length;

  return (
    <div className="no-print sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50/95 p-3 shadow-sm backdrop-blur">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-brand-900">
          {allMatching
            ? <>All {total} matching products selected / كل المنتجات المطابقة</>
            : <>{selectedIds.length} selected / محدد</>}
          {!allMatching && offPage > 0 && <span className="ml-2 font-normal text-brand-700">including {offPage} from other pages</span>}
        </p>
        {manage && (allMatching
          ? <p className="mt-1 text-xs text-brand-800">
              Every product matching the filters, on every page.{' '}
              <button type="button" onClick={manage.onSelectPageOnly} className="font-semibold underline">Select this page only</button>
            </p>
          : canWidenToAll && <p className="mt-1 text-xs text-brand-800">
              Only the {selectedIds.length} ticked on this page.{' '}
              <button type="button" onClick={manage.onSelectAllMatching} className="font-semibold underline">Select all {total} matching products</button>
            </p>)}
        {!allMatching && dropped > 0 && (
          <p role="status" className="mt-1 text-xs font-medium text-amber-800">
            Only the first {MAX_LABEL_SELECTION} of {selectedIds.length} selected products will be printed.
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <X className="h-4 w-4" /> Clear / مسح
        </button>
        {/* Printing works on ticked products only, so it is hidden while "all matching" is on. */}
        {!allMatching && rollout.pricingCardEnabled && (
          <Link
            to={`/products/pricing-cards?ids=${encodeURIComponent(printable.join(','))}`}
            className="inline-flex items-center gap-2 rounded-lg border border-brand-300 bg-white px-4 py-2 text-sm font-semibold text-brand-800 hover:bg-brand-100"
          >
            <Printer className="h-4 w-4" /> Print pricing cards ({printable.length})
          </Link>
        )}
        {!allMatching && rollout.legacyEnabled && (
          <Link
            to={`/products/labels?ids=${encodeURIComponent(printable.join(','))}`}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
          >
            <Printer className="h-4 w-4" /> Print Labels ({printable.length}) / طباعة الملصقات
          </Link>
        )}
        {manage && (manage.archived
          ? <button
              type="button"
              onClick={manage.onAction}
              className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
            >
              <Trash2 className="h-4 w-4" /> Delete selected ({actionCount}) / حذف المحدد
            </button>
          : <button
              type="button"
              onClick={manage.onAction}
              className="inline-flex items-center gap-2 rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
            >
              <Archive className="h-4 w-4" /> Archive selected ({actionCount}) / أرشفة المحدد
            </button>)}
      </div>
    </div>
  );
};
