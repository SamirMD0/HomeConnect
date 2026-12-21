import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Search, X } from 'lucide-react';
import {
  UNCATEGORIZED,
  LEVEL_HEADINGS,
  buildCategoryTree,
  categoryLabel,
  searchCategories,
  type CategoryNode,
} from '../../../../shared/category-tree';
import { AddCategory } from './AddCategory';
import { Button, FormField, Input } from '../../components/ui';
import { portalToBody } from '../../components/ui/portal';
import { cn } from '../../lib/cn';
import { useCategories, type Category } from './categories';

interface Props {
  categories: Category[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** Filter mode: "All categories" and "No category" are choices and a whole family can be picked. */
  filter?: boolean;
  loading?: boolean;
  /** Replaces the default label; also the accessible name of the button. */
  label?: string;
  /** Keep the label for screen readers only (a table cell already names the column). */
  hideLabel?: boolean;
  /** Shown when nothing is chosen in assign mode. */
  emptyLabel?: string;
  /** Admin tools shown at the foot of the panel. */
  footer?: (context: { parentId: string; close: () => void }) => React.ReactNode;
  className?: string;
}

/**
 * One category picker for the whole desktop app: Family → Sub-family → Category in
 * three columns (one at a time on a narrow window), with a search across all levels.
 */
export function CategorySelect({
  categories,
  value,
  onChange,
  disabled,
  filter = false,
  loading = false,
  label,
  hideLabel,
  emptyLabel,
  footer,
  className,
}: Props) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState('');
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [place, setPlace] = useState<React.CSSProperties>({});
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const panelId = useId();
  const name = label ?? (filter ? 'Filter by category' : 'Category');

  const tree = useMemo(
    () => buildCategoryTree(categories, { assignableOnly: false }),
    [categories]
  );
  const parentById = useMemo(
    () => new Map(categories.map((row) => [row.id, row.parentId] as const)),
    [categories]
  );
  const inactiveRow = value ? categories.find((row) => row.id === value) : undefined;
  const known = value === '' || value === UNCATEGORIZED || tree.byId.has(value);

  const chainOf = (id: string) => {
    const chain: string[] = [];
    const seen = new Set<string>();
    for (let cursor: string | null | undefined = id; cursor && !seen.has(cursor); ) {
      seen.add(cursor);
      chain.unshift(cursor);
      cursor = parentById.get(cursor);
    }
    return chain;
  };

  const close = (returnFocus = true) => {
    setOpen(false);
    setTerm('');
    if (returnFocus) triggerRef.current?.focus();
  };

  // Floating panel: fixed to the viewport (in a portal, so no ancestor's backdrop-filter
  // or transform can shift it), under the field, or above it when there is no room below.
  const reposition = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return false;
    if (rect.bottom < 0 || rect.top > window.innerHeight) return false; // the field left the view
    const width = Math.min(700, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    setPlace(
      below < 380 && above > below
        ? { left, width, bottom: window.innerHeight - rect.top + 4, maxHeight: above }
        : { left, width, top: rect.bottom + 4, maxHeight: Math.max(below, 240) }
    );
    return true;
  };

  useEffect(() => {
    if (!open) return;
    // Escape closes only the panel, not a dialog around it: Modal listens on the document,
    // and this window listener runs first. Tab stays inside the panel for the same reason
    // (the Modal's focus trap would otherwise pull focus back into the dialog).
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopImmediatePropagation();
        event.preventDefault();
        close();
        return;
      }
      const panel = panelRef.current;
      if (event.key !== 'Tab' || !panel || !(document.activeElement instanceof Node) || !panel.contains(document.activeElement)) return;
      event.stopImmediatePropagation();
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>('button:not([disabled]),input,select,[tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (first && last && !event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (first && last && event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      }
    };
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!wrapRef.current?.contains(target) && !panelRef.current?.contains(target)) close(false);
    };
    const onMove = () => {
      if (!reposition()) close(false);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const openPanel = () => {
    if (disabled) return;
    // Start where the current choice lives, minus the choice itself when it is a leaf.
    const chain = value && tree.byId.has(value) ? chainOf(value) : [];
    setOpenIds(chain.filter((id) => (tree.byId.get(id)?.children.length ?? 0) > 0));
    reposition();
    setOpen(true);
    window.setTimeout(() => searchRef.current?.focus(), 0);
  };

  const choose = (next: string) => {
    onChange(next);
    close();
  };

  const selectable = (node: CategoryNode) => filter || node.assignable;
  const columns = [0, 1, 2].map((level) => {
    if (level === 0) return tree.roots;
    const parent = openIds[level - 1];
    return parent ? (tree.byId.get(parent)?.children ?? []) : [];
  });
  const depth = Math.min(3, openIds.length + 1);
  const viewedParent = openIds[openIds.length - 1] ?? '';
  const results = term.trim() ? searchCategories(tree, term) : [];

  const triggerText = loading
    ? 'Loading categories…'
    : value === UNCATEGORIZED
      ? 'No category'
      : !value
        ? (emptyLabel ?? (filter ? 'All categories' : 'No category'))
        : known
          ? categoryLabel(tree, value)
          : inactiveRow
            ? `${inactiveRow.path} (inactive)`
            : 'Current category (unavailable)';

  const moveFocus = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>('[data-option],input[data-search]') ?? []
    ).filter((el) => el.offsetParent !== null);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = items[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) {
      event.preventDefault();
      next.focus();
    }
  };

  const optionClass = (active: boolean) =>
    cn(
      'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm',
      'hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40',
      active ? 'bg-brand-50 font-semibold text-brand-800' : 'text-slate-700'
    );

  const row = (node: CategoryNode, level: number) => {
    const hasChildren = node.children.length > 0;
    const isOpen = openIds[level] === node.id;
    const isValue = value === node.id;
    return (
      <li key={node.id}>
        <button
          type="button"
          data-option
          aria-current={isValue ? 'true' : undefined}
          aria-expanded={hasChildren ? isOpen : undefined}
          disabled={!hasChildren && !selectable(node)}
          className={cn(optionClass(isOpen || isValue), !hasChildren && !selectable(node) && 'opacity-50')}
          onClick={() => {
            if (hasChildren) setOpenIds([...openIds.slice(0, level), node.id]);
            else choose(node.id);
          }}
        >
          <span dir="auto" title={node.name} className="min-w-0 break-words">
            {node.name}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-xs text-slate-500">
            {node.count !== undefined && <span className="tabular-nums">{node.count}</span>}
            {hasChildren && <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />}
          </span>
        </button>
      </li>
    );
  };

  const panel = (
    <div
      ref={panelRef}
      id={panelId}
      role="dialog"
      aria-label={name}
      onKeyDown={moveFocus}
      style={place}
      className="fixed z-[70] overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <Input
            ref={searchRef}
            data-search
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="Search categories"
            aria-label="Search categories"
            className="pl-8 pr-8"
            dir="auto"
          />
          {term && (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 hover:bg-slate-100"
              onClick={() => {
                setTerm('');
                searchRef.current?.focus();
              }}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        {filter && (
          <Button
            variant={value === '' ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => choose('')}
          >
            All categories
          </Button>
        )}
        <Button
            variant={(filter ? value === UNCATEGORIZED : value === '' && !emptyLabel) ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => choose(filter ? UNCATEGORIZED : '')}
          >
            No category
        </Button>
      </div>

      {term.trim() ? (
        <ul className="max-h-72 overflow-y-auto p-2" aria-label="Search results">
          {results.length === 0 && <li className="px-2.5 py-3 text-sm text-slate-500">No category matches.</li>}
          {results.map((node) => (
            <li key={node.id}>
              <button
                type="button"
                data-option
                disabled={!selectable(node)}
                className={cn(optionClass(value === node.id), !selectable(node) && 'opacity-50')}
                onClick={() => choose(node.id)}
              >
                <span className="min-w-0">
                  <span dir="auto" title={node.name} className="block break-words">
                    {node.name}
                  </span>
                  {node.parentPath && (
                    <span dir="auto" title={node.parentPath} className="block break-words text-xs font-normal text-slate-500">
                      {node.parentPath}
                    </span>
                  )}
                </span>
                {node.count !== undefined && (
                  <span className="shrink-0 text-xs tabular-nums text-slate-500">{node.count}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div>
          {depth > 1 && (
            <div className="border-b border-slate-100 p-2 md:hidden">
              <Button
                variant="secondary"
                size="sm"
                icon={<ChevronLeft />}
                onClick={() => setOpenIds(openIds.slice(0, -1))}
              >
                Back
              </Button>
            </div>
          )}
          <div className="grid md:grid-cols-3 md:divide-x md:divide-slate-100">
            {columns.map((nodes, level) => {
              const parent = level > 0 ? tree.byId.get(openIds[level - 1] ?? '') : undefined;
              return (
                <section
                  key={level}
                  aria-label={LEVEL_HEADINGS[level]}
                  className={cn('min-w-0 p-2', level + 1 === depth ? 'block' : 'hidden md:block')}
                >
                  <h4 className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    {LEVEL_HEADINGS[level]}
                  </h4>
                  <ul className="max-h-64 overflow-y-auto">
                    {filter && parent && (
                      <li>
                        <button
                          type="button"
                          data-option
                          className={optionClass(value === parent.id)}
                          onClick={() => choose(parent.id)}
                        >
                          <span dir="auto" title={`All of ${parent.name}`} className="min-w-0 break-words">
                            All of {parent.name}
                          </span>
                          {parent.count !== undefined && (
                            <span className="shrink-0 text-xs tabular-nums text-slate-500">{parent.count}</span>
                          )}
                        </button>
                      </li>
                    )}
                    {nodes.map((node) => row(node, level))}
                    {nodes.length === 0 && level === 0 && (
                      <li className="px-2.5 py-2 text-sm text-slate-500">No categories yet.</li>
                    )}
                    {nodes.length === 0 && level > 0 && !parent && (
                      <li className="hidden px-2.5 py-2 text-sm text-slate-400 md:block">
                        Choose a {level === 1 ? 'family' : 'sub-family'}
                      </li>
                    )}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {footer && (
        <div className="border-t border-slate-100 p-2">
          <FooterSlot render={footer} parentId={viewedParent} onClose={() => close()} />
        </div>
      )}
    </div>
  );

  return (
    <div ref={wrapRef} className={cn('relative', className)}>
      <FormField label={name} className={hideLabel ? '[&>label]:sr-only' : undefined}>
        {(field) => (
          <button
            {...field}
            ref={triggerRef}
            type="button"
            disabled={disabled || loading}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            aria-label={name}
            onClick={() => (open ? close(false) : openPanel())}
            className={cn(
              'flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-slate-300 bg-white px-3 text-left text-sm text-slate-800 shadow-sm',
              'hover:border-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40',
              'disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500',
              !value && !filter && 'text-slate-500'
            )}
          >
            <span dir="auto" className="min-w-0 truncate">
              {triggerText}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          </button>
        )}
      </FormField>
      {open && portalToBody(panel)}
    </div>
  );
}

export function CategoryPicker({
  allowCreate,
  ...props
}: { allowCreate?: boolean } & Omit<Props, 'categories' | 'filter' | 'loading' | 'footer'>) {
  const query = useCategories();
  const rows = query.data ?? [];
  return (
    <div>
      <CategorySelect
        {...props}
        categories={rows}
        loading={query.isLoading}
        footer={
          allowCreate
            ? ({ parentId, close }) => (
                <AddCategory
                  rows={rows}
                  defaultParentId={parentId}
                  onCreated={(id) => {
                    props.onChange(id);
                    close();
                  }}
                />
              )
            : undefined
        }
      />
      {query.isError && (
        <div role="alert" className="mt-1 flex items-center gap-2 text-xs text-red-600">
          <span>Unable to load categories. Current assignment is preserved.</span>
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw />}
            isLoading={query.isFetching}
            onClick={() => query.refetch()}
          >
            Retry
          </Button>
        </div>
      )}
    </div>
  );
}

function FooterSlot({
  render,
  parentId,
  onClose,
}: {
  render: NonNullable<Props['footer']>;
  parentId: string;
  onClose: () => void;
}) {
  return <>{render({ parentId, close: onClose })}</>;
}
