import React from 'react';
import { ArrowUpDown, Check, ChevronDown, Columns3, Filter, Loader2, RefreshCw, Search } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../shadcn/popover';
import { cn } from '../../lib/cn';
import { buttonClasses, IconButton } from './Button';

const control = 'h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/40';

export interface TableToolbarProps {
  search?: {
    value: string; onChange: (value: string) => void; placeholder?: string;
    /** Accessible name; "Search" when left out. */
    label?: string;
    /** What Enter does, for a list that takes scanned codes. */
    onSubmit?: () => void;
    /** A refetch is in flight. */
    busy?: boolean;
  };
  /** The search input, so a scanner page can return focus to it. */
  searchRef?: React.Ref<HTMLInputElement>;
  dateRange?: { from: string; to: string; onChange: (from: string, to: string) => void };
  /** Filter fields, shown in a panel under the Filter button; `active` counts applied ones. */
  filter?: { content: React.ReactNode; active?: number; className?: string };
  sort?: { value: string; options: { value: string; label: string }[]; onChange: (value: string) => void };
  columns?: { options: string[]; hidden: string[]; onChange: (hidden: string[]) => void };
  onRefresh?: () => void;
  /** Extra buttons for this list, before Refresh. */
  actions?: React.ReactNode;
}

function ToolbarMenu({ label, icon, badge, className, children }: { label: string; icon: React.ReactNode; badge?: number; className?: string; children: React.ReactNode }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} className={buttonClasses('secondary', 'md', 'px-3')}>
          {icon}<span>{label}</span>
          {!!badge && <span className="rounded-md bg-brand-100 px-1.5 text-[11px] text-brand-800">{badge}</span>}
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className={cn('max-h-[60vh] w-64 overflow-y-auto p-2', className)}>{children}</PopoverContent>
    </Popover>
  );
}

const option = 'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-sm hover:bg-slate-100 focus-visible:bg-slate-100';

/**
 * The row above a table, inside its panel: search and dates at the start;
 * filter, sort, columns and refresh at the end. A small master list passes only
 * `search` and gets only the search field.
 */
export const TableToolbar: React.FC<TableToolbarProps> = ({ search, searchRef, dateRange, filter, sort, columns, onRefresh, actions }) => (
  <div className="no-print flex flex-wrap items-center justify-between gap-3">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {search && (
        <label className="relative block w-80 max-w-full">
          <Search aria-hidden="true" className="pointer-events-none absolute end-3 top-2.5 size-4 text-slate-500" />
          <input type="search" aria-label={search.label ?? 'Search'} placeholder={search.placeholder ?? 'Search'} value={search.value}
            ref={searchRef}
            onKeyDown={search.onSubmit && ((event) => { if (event.key === 'Enter') { event.preventDefault(); search.onSubmit!(); } })}
            onChange={(event) => search.onChange(event.target.value)} className={cn(control, 'user-text-input w-full pe-9')} />
          {search.busy && <Loader2 aria-hidden="true" className="absolute end-9 top-2.5 size-4 animate-spin text-slate-400 motion-reduce:animate-none" />}
        </label>
      )}
      {dateRange && (
        <div role="group" aria-label="Date range" className="flex flex-wrap items-center gap-1 text-sm text-slate-600">
          <input type="date" aria-label="From date" className={control} value={dateRange.from} max={dateRange.to || undefined}
            onChange={(event) => dateRange.onChange(event.target.value, dateRange.to)} />
          <span>to</span>
          <input type="date" aria-label="To date" className={control} value={dateRange.to} min={dateRange.from || undefined}
            onChange={(event) => dateRange.onChange(dateRange.from, event.target.value)} />
        </div>
      )}
    </div>
    {(filter || sort || columns || onRefresh || actions) && (
      <div className="ms-auto flex flex-wrap items-center gap-2">
        {filter && <ToolbarMenu label="Filter" badge={filter.active} className={filter.className} icon={<Filter aria-hidden="true" className="size-4" />}>{filter.content}</ToolbarMenu>}
        {sort && (
          <ToolbarMenu label="Sort By" icon={<ArrowUpDown aria-hidden="true" className="size-4" />}>
            {sort.options.map((item) => (
              <button type="button" key={item.value} aria-pressed={sort.value === item.value} className={option} onClick={() => sort.onChange(item.value)}>
                <span className="flex-1">{item.label}</span>
                {sort.value === item.value && <Check aria-hidden="true" className="size-4 text-brand-600" />}
              </button>
            ))}
          </ToolbarMenu>
        )}
        {columns && (
          <ToolbarMenu label="Columns" icon={<Columns3 aria-hidden="true" className="size-4" />}>
            {columns.options.map((name) => (
              <label key={name} className={option}>
                <input type="checkbox" checked={!columns.hidden.includes(name)}
                  onChange={() => columns.onChange(columns.hidden.includes(name) ? columns.hidden.filter((item) => item !== name) : [...columns.hidden, name])} />
                {name}
              </label>
            ))}
          </ToolbarMenu>
        )}
        {actions}
        {onRefresh && <IconButton label="Refresh" variant="secondary" icon={<RefreshCw />} onClick={onRefresh} />}
      </div>
    )}
  </div>
);

/** The card holding a list: toolbar, table (with `framed={false}`) and pagination. */
export const TablePanel: React.FC<{ toolbar?: React.ReactNode; footer?: React.ReactNode; children: React.ReactNode }> = ({ toolbar, footer, children }) => (
  <section className="table-panel min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white/85 p-4 shadow-sm">
    {toolbar}
    {children}
    {footer}
  </section>
);
