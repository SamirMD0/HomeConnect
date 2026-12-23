import React, { useState } from 'react';
import { cn } from '../../lib/cn';
import { RowMenu, type RowMenuItem } from './RowMenu';

export interface Column<T> {
  header: string;
  accessor: keyof T | ((item: T) => React.ReactNode);
  className?: string;
  /** Amounts and quantities go to the end with tabular figures. */
  align?: 'start' | 'end';
  /** IDs, SKUs and references: muted and kept left to right inside Arabic text. */
  code?: boolean;
}

interface TableProps<T> {
  data: T[];
  columns: Column<T>[];
  keyExtractor: (item: T) => string | number;
  onRowClick?: (item: T) => void;
  emptyState?: React.ReactNode;
  /** Headers of the columns the user switched off. */
  hiddenColumns?: string[];
  /** Adds the final ellipsis column. */
  rowActions?: (item: T) => RowMenuItem[];
  /** Accessible name of a row's menu; "Actions" when left out. */
  rowActionsLabel?: (item: T) => string;
  /** False inside a `TablePanel`, which already draws the card. */
  framed?: boolean;
}

export function Table<T>({ data, columns, keyExtractor, onRowClick, emptyState, hiddenColumns, rowActions, rowActionsLabel, framed = true }: TableProps<T>) {
  const [menu, setMenu] = useState<string | number | null>(null);
  if (data.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }
  const shown = hiddenColumns ? columns.filter((col) => !hiddenColumns.includes(col.header)) : columns;
  const cellClass = (col: Column<T>) => cn('px-4', col.align === 'end' && 'text-end tabular-nums', col.className);

  return (
    <div className={cn('data-table-wrap w-full overflow-x-auto', framed && 'rounded-xl border border-slate-200 bg-white shadow-sm')}>
      <table className="w-full text-start text-sm text-slate-700">
        <thead className="border-b border-slate-200 text-sm font-semibold text-slate-800">
          <tr>
            {shown.map((col, idx) => (
              <th key={idx} scope="col" className={cn('whitespace-nowrap py-3 text-start', cellClass(col))}>
                {col.header}
              </th>
            ))}
            {rowActions && <th scope="col" className="no-print w-16 px-4 py-3 text-end">Action</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200/70">
          {data.map((item) => {
            const key = keyExtractor(item);
            return (
              <tr
                key={key}
                onClick={() => onRowClick?.(item)}
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={onRowClick && ((event) => {
                  if (event.key === 'Enter' && event.target === event.currentTarget) onRowClick(item);
                })}
                className={cn('group h-12 transition-colors', onRowClick && 'cursor-pointer hover:bg-brand-50/60 focus-visible:bg-brand-50')}
              >
                {shown.map((col, idx) => {
                  const value = typeof col.accessor === 'function' ? col.accessor(item) : (item[col.accessor] as React.ReactNode);
                  return (
                    <td key={idx} className={cn('py-2', cellClass(col))}>
                      {col.code ? <bdi dir="ltr" className="whitespace-nowrap text-slate-500">{value}</bdi> : value}
                    </td>
                  );
                })}
                {rowActions && (
                  <td className="no-print px-4 py-1 text-end" onClick={(event) => event.stopPropagation()}>
                    <RowMenu compact label={rowActionsLabel?.(item) ?? 'Actions'} items={rowActions(item)} open={menu === key} onOpenChange={(open) => setMenu(open ? key : null)} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
