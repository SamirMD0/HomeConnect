import { ParentWarning } from '../../features/categories/AddCategory';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, FileSpreadsheet, FolderPlus, Package, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import {
  Badge, Button, FormDialog, FormField, FormSection, Input, Modal, PageHeader, Select, Table, titleColumn, TablePanel, TableToolbar,
  buttonClasses, downloadCsv, toCsv, type Column, type ExportColumn, type RowMenuItem,
} from '../../components/ui';
import { useAuth } from '../../hooks/useAuth';
import {
  useCategories,
  useCategoryMutation,
  type Category,
  type CategoryInput,
} from '../../features/categories/categories';

export function CategoriesPage() {
  const { user } = useAuth();
  const admin = user?.role === 'ADMIN';
  const query = useCategories();
  const mutation = useCategoryMutation();
  const [editing, setEditing] = useState<Category | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [error, setError] = useState('');
  const rows = [...(query.data ?? [])].sort(
    (a, b) => a.path.localeCompare(b.path, 'en') || a.id.localeCompare(b.id)
  );
  // Only families show until a row is opened; a search opens its matches.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [term, setTerm] = useState('');
  const [creation, setCreation] = useState({ parentId: '', title: 'Add family' });
  const start = (title: string, parentId = '') => {
    setCreation({ title, parentId });
    setError('');
    setEditing(null);
  };
  const children = new Map<string | null, Category[]>();
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const row of rows) {
    const parent = row.parentId && byId.has(row.parentId) ? row.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), row]);
  }
  const total = (row: Category): number => row.productCount + (children.get(row.id) ?? []).reduce((n, child) => n + total(child), 0);
  // A search shows each match with the families above it, whatever is collapsed.
  const wanted = term.trim().toLocaleLowerCase();
  const shown = new Set<string>();
  if (wanted) {
    for (const row of rows) {
      if (!row.name.toLocaleLowerCase().includes(wanted)) continue;
      for (let cursor: Category | undefined = row; cursor && !shown.has(cursor.id); cursor = byId.get(cursor.parentId ?? '')) shown.add(cursor.id);
    }
  }
  const visible = (id: string | null): Category[] =>
    (children.get(id) ?? [])
      .filter(row => !wanted || shown.has(row.id))
      .flatMap(row => [row, ...(expanded.has(row.id) || wanted ? visible(row.id) : [])]);
  const parents = rows.filter(row => row.childCount > 0);
  const save = async (input: CategoryInput) => {
    try {
      await mutation.mutateAsync({ id: editing?.id, input });
    } catch (failure) {
      throw new Error(message(failure));
    }
    if (input.parentId) setExpanded(current => new Set(current).add(input.parentId!));
  };
  const remove = async () => {
    if (!deleting) return;
    setError('');
    try {
      await mutation.mutateAsync({ id: deleting.id, remove: true });
      setDeleting(null);
    } catch (failure) {
      setError(message(failure));
    }
  };
  const levelName = (row: Category) => (row.level === 1 ? 'Family' : row.level === 2 ? 'Sub-family' : 'Category');
  const status = (row: Category) => {
    const parent = byId.get(row.parentId ?? '');
    const inactiveParent = parent?.isActive === false || byId.get(parent?.parentId ?? '')?.isActive === false;
    return !row.isActive ? 'Inactive' : inactiveParent ? 'Inactive parent' : 'Active';
  };
  const columns: Column<Category>[] = [
    titleColumn({
      header: 'Family / category',
      text: row => row.name,
      name: row => <div className="flex items-center" style={{ paddingInlineStart: 24 * (row.level - 1) }}>
        {row.childCount > 0 ? <button type="button" aria-label={'Toggle ' + row.name} className="me-2 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-600 hover:bg-slate-100" aria-expanded={expanded.has(row.id) || Boolean(wanted)} onClick={() => {
          const next = new Set(expanded);
          if (next.has(row.id)) next.delete(row.id); else next.add(row.id);
          setExpanded(next);
        }}>{expanded.has(row.id) || wanted ? <ChevronDown className="h-4 w-4" aria-hidden="true" /> : <ChevronRight className="h-4 w-4" aria-hidden="true" />}</button> : <span className="me-2 inline-block w-6 shrink-0" />}
        <Link title={row.path} dir="auto" className="font-semibold text-slate-900 hover:text-brand-700 hover:underline" to={`/products?categoryId=${encodeURIComponent(row.id)}`}>{row.name}</Link>
      </div>,
    }),
    { header: 'Level', accessor: row => `${row.level} · ${levelName(row)}`, className: 'whitespace-nowrap text-slate-500' },
    { header: 'Direct', accessor: 'productCount', className: 'tabular-nums' },
    { header: 'Total', accessor: total, className: 'font-semibold tabular-nums' },
    {
      header: 'Status',
      accessor: row => <Badge tone={status(row) === 'Active' ? 'brand' : status(row) === 'Inactive' ? 'neutral' : 'warning'}>{status(row)}</Badge>,
    },
  ];
  const actions = (row: Category): RowMenuItem[] => categoryActions(row, {
    addSubFamily: () => start('Add sub-family', row.id),
    addCategory: () => start('Add category', row.id),
    edit: () => { setError(''); setEditing(row); },
    remove: () => { setError(''); setDeleting(row); },
  });
  const exportList = () => {
    // Every match and everything above it, whether or not its row is open.
    const matching = (id: string | null): Category[] => (children.get(id) ?? [])
      .filter(row => !wanted || shown.has(row.id))
      .flatMap(row => [row, ...matching(row.id)]);
    const exported: ExportColumn<Category>[] = [
      { header: 'Name', value: row => row.name },
      { header: 'Path', value: row => row.path },
      { header: 'Level', value: levelName },
      { header: 'Direct products', value: row => row.productCount },
      { header: 'Total products', value: total },
      { header: 'Status', value: status },
    ];
    downloadCsv(`categories-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(exported, matching(null)));
  };

  return (
    <div className="space-y-5" lang="en" dir="ltr">
      <PageHeader
        title="Product categories"
        actions={<Link to="/products" className={buttonClasses('secondary')}>
          <Package className="h-4 w-4" aria-hidden="true" />
          Products
        </Link>}
        print
        exports={rows.length ? [{ label: 'Export CSV (Excel)', icon: FileSpreadsheet, onSelect: exportList }] : undefined}
        addNew={admin ? { label: 'Add family', onClick: () => start('Add family') } : undefined}
      />
      {query.isLoading && <p>Loading categories…</p>}
      {query.isError && (
        <div role="alert" className="flex items-center gap-3">
          <span>Unable to load categories.</span>
          <Button variant="secondary" size="sm" icon={<RefreshCw />} onClick={() => query.refetch()}>
            Retry
          </Button>
        </div>
      )}
      {query.data && (
        <TablePanel
          toolbar={rows.length > 0 && <TableToolbar
            search={{ value: term, onChange: setTerm, label: 'Search categories', placeholder: 'Search categories' }}
            onRefresh={() => { void query.refetch(); }}
            actions={<>
              {term && <Button variant="secondary" icon={<X />} onClick={() => setTerm('')}>Clear</Button>}
              <Button variant="secondary" icon={<ChevronsUpDown />} onClick={() => setExpanded(new Set(parents.map(row => row.id)))}>Expand all</Button>
              <Button variant="secondary" icon={<ChevronsDownUp />} onClick={() => setExpanded(new Set())}>Collapse all</Button>
            </>}
          />}
        >
          <Table
            framed={false}
            data={visible(null)}
            columns={columns}
            keyExtractor={row => row.id}
            rowActions={admin ? actions : undefined}
            rowActionsLabel={row => 'Actions for ' + row.name}
            emptyState={<p className="p-8 text-center text-sm text-slate-500">
              {rows.length ? 'No categories match your search.' : 'No categories yet. Create your own groupings; existing products stay uncategorized.'}
            </p>}
          />
        </TablePanel>
      )}
      {editing !== undefined && (
        <CategoryEditor
          key={editing?.id ?? 'new'}
          category={editing}
          creation={creation}
          rows={rows}
          pending={mutation.isPending}
          onClose={() => setEditing(undefined)}
          onSave={save}
        />
      )}
      <Modal
        isOpen={Boolean(deleting)}
        title="Delete category"
        onClose={() => {
          if (!mutation.isPending) setDeleting(null);
        }}
      >
        <p>Delete {deleting?.path}? Only an empty category without children can be deleted.</p>
        {error && (
          <p role="alert" className="mt-3 text-red-600">
            {error}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" icon={<X />} disabled={mutation.isPending} onClick={() => setDeleting(null)}>
            Cancel
          </Button>
          <Button variant="danger" icon={<Trash2 />} disabled={mutation.isPending} onClick={remove}>
            Delete category
          </Button>
        </div>
      </Modal>
    </div>
  );
}

/** A row's menu: what can sit below it, then edit and delete. Only an empty category can be deleted. */
export function categoryActions(
  row: Category,
  run: { addSubFamily: () => void; addCategory: () => void; edit: () => void; remove: () => void }
): RowMenuItem[] {
  const inUse = row.productCount > 0 || row.childCount > 0;
  return [
    ...(row.level === 1 ? [{ label: 'Add sub-family', icon: FolderPlus, onSelect: run.addSubFamily }] : []),
    ...(row.level < 3 ? [{ label: 'Add category', icon: Plus, onSelect: run.addCategory }] : []),
    { label: 'Edit', icon: Pencil, onSelect: run.edit },
    {
      label: 'Delete',
      icon: Trash2,
      tone: 'danger' as const,
      disabled: inUse,
      title: inUse ? 'In-use categories cannot be deleted. Deactivate instead.' : 'Delete empty category',
      onSelect: run.remove,
    },
  ];
}

function CategoryEditor({
  creation,
  category,
  rows,
  pending,
  onClose,
  onSave,
}: {
  creation: { title: string; parentId: string };
  category: Category | null;
  rows: Category[];
  pending: boolean;
  onClose: () => void;
  onSave: (input: CategoryInput) => Promise<void>;
}) {
  const [name, setName] = useState(category?.name ?? '');
  const [parentId, setParentId] = useState(category ? category.parentId ?? '' : creation.parentId);
  const parent = rows.find(row => row.id === parentId);
  const [active, setActive] = useState(category?.isActive ?? true);
  const excluded = new Set(category ? [category.id] : []);
  for (let pass = 0; pass < rows.length; pass++)
    for (const row of rows) if (row.parentId && excluded.has(row.parentId)) excluded.add(row.id);
  return (
    <FormDialog
      isOpen
      title={category ? 'Edit category' : creation.title}
      size="lg"
      submitLabel="Save category"
      submitDisabled={!name.trim()}
      onClose={onClose}
      onSubmit={() => onSave({ name: name.trim(), parentId: parentId || null, isActive: active })}
    >
      <FormSection title="Category details">
        <FormField label="Category name" required>
          {(field) => (
            <Input
              {...field}
              required
              dir="auto"
              maxLength={120}
              value={name}
              disabled={pending}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </FormField>
        <FormField
          label="Parent category"
          hint="Leave empty for a top-level category. Maximum three levels."
        >
          {(field) => (
            <Select
              {...field}
              value={parentId}
              disabled={pending || !category}
              onChange={(event) => setParentId(event.target.value)}
            >
              <option value="">No parent (top level)</option>
              {rows
                .filter((row) => !excluded.has(row.id) && row.level < 3)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.path}
                  </option>
                ))}
            </Select>
          )}
        </FormField>
      </FormSection>
      {parent && parent.id !== category?.parentId && parent.productCount > 0 && <ParentWarning parent={parent} />}
      {creation.title === 'Add sub-family' && !category && <p className="text-sm">Add a category beneath this new group to make it a sub-family.</p>}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={active}
          disabled={pending}
          onChange={(event) => setActive(event.target.checked)}
        />
        Active
      </label>
      <p className="text-xs text-slate-500">
        Inactive categories retain existing products but cannot receive new assignments.
      </p>
    </FormDialog>
  );
}
function message(error: unknown): string {
  const response = (
    error as { response?: { data?: { error?: { message?: string }; message?: string } } }
  )?.response?.data;
  return response?.error?.message ?? response?.message ?? 'Unable to save category. Please retry.';
}
