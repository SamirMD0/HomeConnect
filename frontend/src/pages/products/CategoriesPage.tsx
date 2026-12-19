import { ParentWarning } from '../../features/categories/AddCategory';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Button, FormField, Input, Modal, Select } from '../../components/ui';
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
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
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
  const visible = (id: string | null): Category[] => (children.get(id) ?? []).flatMap(row => [row, ...(collapsed.has(row.id) ? [] : visible(row.id))]);
  const save = async (input: CategoryInput) => {
    setError('');
    try {
      await mutation.mutateAsync({ id: editing?.id, input });
      if (input.parentId) setCollapsed(current => {
        const next = new Set(current);
        next.delete(input.parentId!);
        return next;
      });
      setEditing(undefined);
    } catch (failure) {
      setError(message(failure));
    }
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
  return (
    <div className="space-y-5" lang="en" dir="ltr">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Product categories</h1>
          <p className="text-sm text-slate-500">
            Expand a family to view its sub-families and categories. Totals include all descendants.
          </p>
        </div>
        <div className="flex gap-3">
          <Link to="/products" className="self-center text-brand-700">
            Products
          </Link>
          {admin && (
            <Button onClick={() => start('Add family')}>Add family</Button>
          )}
        </div>
      </header>
      {query.isLoading && <p>Loading categories…</p>}
      {query.isError && (
        <p role="alert">
          Unable to load categories.{' '}
          <button className="underline" onClick={() => query.refetch()}>
            Retry
          </button>
        </p>
      )}
      {query.data && (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-100 font-semibold">
              <tr>
                <th className="p-3">Family / category</th>
                <th className="p-3">Level</th>
                <th className="p-3">Direct</th><th className="p-3">Total</th>
                <th className="p-3">Status</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible(null).map(row => {
                const parent = byId.get(row.parentId ?? '');
                const inactive = parent?.isActive === false || byId.get(parent?.parentId ?? '')?.isActive === false;
                const level = row.level === 1 ? 'Family' : row.childCount ? 'Sub-family' : 'Category';
                return <tr key={row.id} className="border-t border-slate-100">
                  <td className="p-3" style={{ paddingLeft: 12 + 24 * (row.level - 1) }}>
                    {row.childCount > 0 ? <button type="button" aria-label={'Toggle ' + row.name} className="mr-2 w-5" aria-expanded={!collapsed.has(row.id)} onClick={() => {
                      const next = new Set(collapsed);
                      if (next.has(row.id)) next.delete(row.id); else next.add(row.id);
                      setCollapsed(next);
                    }}>{collapsed.has(row.id) ? '▸' : '▾'}</button> : <span className="inline-block w-7" />}
                    <Link title={row.path} className="font-medium text-brand-700 hover:underline" to={`/products?categoryId=${encodeURIComponent(row.id)}`}>{row.name}</Link>
                  </td>
                  <td className="p-3 text-slate-500">{row.level} · {level}</td>
                  <td className="p-3">{row.productCount}</td><td className="p-3 font-semibold">{total(row)}</td>
                  <td className="p-3">{!row.isActive ? 'Inactive' : inactive ? 'Inactive parent' : 'Active'}</td>
                  <td className="flex flex-wrap gap-2 p-3">
                    {admin && row.level === 1 && <Button size="sm" variant="secondary" onClick={() => start('Add sub-family', row.id)}>Add sub-family</Button>}
                    {admin && row.level < 3 && <Button size="sm" variant="secondary" onClick={() => start('Add category', row.id)}>Add category</Button>}
                    {admin && (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setError('');
                            setEditing(row);
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={row.productCount > 0 || row.childCount > 0}
                          title={
                            row.productCount || row.childCount
                              ? 'In-use categories cannot be deleted. Deactivate instead.'
                              : 'Delete empty category'
                          }
                          onClick={() => {
                            setError('');
                            setDeleting(row);
                          }}
                        >
                          Delete
                        </Button>
                      </>
                    )}
                  </td>
                </tr>;
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-slate-500">
                    No categories yet. Create your own groupings; existing products stay
                    uncategorized.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {editing !== undefined && (
        <CategoryEditor
          key={editing?.id ?? 'new'}
          category={editing}
          creation={creation}
          rows={rows}
          pending={mutation.isPending}
          error={error}
          onClose={() => {
            if (!mutation.isPending) setEditing(undefined);
          }}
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
          <Button variant="ghost" disabled={mutation.isPending} onClick={() => setDeleting(null)}>
            Cancel
          </Button>
          <Button disabled={mutation.isPending} onClick={remove}>
            Delete category
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function CategoryEditor({
  creation,
  category,
  rows,
  pending,
  error,
  onClose,
  onSave,
}: {
  creation: { title: string; parentId: string };
  category: Category | null;
  rows: Category[];
  pending: boolean;
  error: string;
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
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!pending) void onSave({ name: name.trim(), parentId: parentId || null, isActive: active });
  };
  return (
    <Modal isOpen title={category ? 'Edit category' : creation.title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {error && (
          <p role="alert" className="text-red-600">
            {error}
          </p>
        )}
        <FormField label="Category name" required>
          {(field) => (
            <Input
              {...field}
              required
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
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending || !name.trim()}>
            Save category
          </Button>
        </div>
      </form>
    </Modal>
  );
}
function message(error: unknown): string {
  const response = (
    error as { response?: { data?: { error?: { message?: string }; message?: string } } }
  )?.response?.data;
  return response?.error?.message ?? response?.message ?? 'Unable to save category. Please retry.';
}
