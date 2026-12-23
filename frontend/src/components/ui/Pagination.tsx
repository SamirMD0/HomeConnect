import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/cn';

interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  /** With `onPageSizeChange`, shows the "rows per page" choice in place of "Page x of y". */
  pageSize?: number;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
}

/** First, last and the neighbours of the current page; null marks a gap. */
export function pageList(current: number, total: number): (number | null)[] {
  const wanted = [...new Set([1, total, current - 1, current, current + 1])]
    .filter((page) => page >= 1 && page <= total)
    .sort((a, b) => a - b);
  return wanted.flatMap((page, index) => {
    const previous = wanted[index - 1];
    if (previous === undefined || page - previous === 1) return [page];
    return page - previous === 2 ? [page - 1, page] : [null, page];
  });
}

const step = 'inline-flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50 disabled:cursor-not-allowed disabled:opacity-50';
const idle = 'border-slate-300 bg-white text-slate-700 hover:border-brand-300 hover:bg-brand-50';

export const Pagination: React.FC<PaginationProps> = ({
  currentPage, totalPages, onPageChange, pageSize, onPageSizeChange, pageSizeOptions = [10, 25, 50, 100],
}) => {
  if (totalPages <= 1 && !onPageSizeChange) return null;

  return (
    <div className="no-print flex flex-wrap items-center justify-between gap-3 px-1 py-2">
      {onPageSizeChange ? (
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Showing
          <select value={pageSize} onChange={(event) => onPageSizeChange(Number(event.target.value))}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-800">
            {pageSizeOptions.map((size) => <option key={size} value={size}>{size} / page</option>)}
          </select>
        </label>
      ) : (
        <p className="text-sm text-slate-600">
          Page <span className="font-semibold">{currentPage}</span> of <span className="font-semibold">{totalPages}</span>
        </p>
      )}
      <nav className="ms-auto flex flex-wrap items-center gap-1" aria-label="Pagination">
        {pageList(currentPage, totalPages).map((page, index) => page === null ? (
          <span key={`gap-${index}`} aria-hidden="true" className="hidden px-1 text-slate-500 sm:inline">…</span>
        ) : (
          <button type="button" key={page} aria-label={`Page ${page}`} aria-current={page === currentPage ? 'page' : undefined}
            onClick={() => onPageChange(page)}
            className={cn(step, 'hidden sm:inline-flex', page === currentPage ? 'border-brand-600 bg-brand-600 text-white' : idle)}>
            {page}
          </button>
        ))}
        <button type="button" disabled={currentPage <= 1} onClick={() => onPageChange(currentPage - 1)} className={cn(step, idle)}>
          <span className="sr-only">Previous</span>
          <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
        </button>
        <button type="button" disabled={currentPage >= totalPages} onClick={() => onPageChange(currentPage + 1)} className={cn(step, idle)}>
          <span className="sr-only">Next</span>
          <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
        </button>
      </nav>
    </div>
  );
};
