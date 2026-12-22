import { useState } from 'react';
import { ExternalLink, Plus, Save, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Input, Select, buttonClasses } from '../../components/ui';
import { useCategoryMutation, type Category } from './categories';

export function ParentWarning({ parent }: { parent: Category }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
      <span dir="auto">
        Adding a child prevents new assignments to {parent.name}. Its {parent.productCount} products will stay there.
      </span>
      <Link
        target="_blank"
        rel="noopener"
        className={buttonClasses('secondary', 'sm')}
        to={'/products?categoryId=' + encodeURIComponent(parent.id)}
      >
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        Move products first
      </Link>
    </div>
  );
}

export function AddCategory({
  rows,
  onCreated,
  defaultParentId = '',
}: {
  rows: Category[];
  onCreated: (id: string) => void;
  /** The family or sub-family being viewed, so the new category starts there. */
  defaultParentId?: string;
}) {
  const [open, setOpen] = useState(false);
  return open ? (
    <InlineEditor
      rows={rows}
      defaultParentId={defaultParentId}
      done={(id) => {
        setOpen(false);
        if (id) onCreated(id);
      }}
    />
  ) : (
    <Button variant="secondary" size="sm" icon={<Plus />} onClick={() => setOpen(true)}>
      Add category
    </Button>
  );
}

function InlineEditor({
  rows,
  done,
  defaultParentId,
}: {
  rows: Category[];
  done: (id?: string) => void;
  defaultParentId: string;
}) {
  const mutation = useCategoryMutation();
  const parents = rows.filter(
    (row) => row.level < 3 && row.isActive && (!row.parentId || rows.some((p) => p.id === row.parentId && p.isActive))
  );
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState(parents.some((row) => row.id === defaultParentId) ? defaultParentId : '');
  const parent = rows.find((row) => row.id === parentId);
  const save = () =>
    mutation.mutate({ input: { name: name.trim(), parentId, isActive: true } }, { onSuccess: (row) => done(row.id) });
  return (
    <fieldset disabled={mutation.isPending} className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
      <Select aria-label="New category parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
        <option value="">Choose family or sub-family…</option>
        {parents.map((row) => (
          <option key={row.id} value={row.id}>
            {row.path}
          </option>
        ))}
      </Select>
      {parent && parent.productCount > 0 && <ParentWarning parent={parent} />}
      <Input
        aria-label="New category name"
        placeholder="Category name"
        dir="auto"
        value={name}
        maxLength={120}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (parent && name.trim()) save();
          }
        }}
      />
      {mutation.isError && <p role="alert" className="text-red-600">Unable to save category. Check for a duplicate name.</p>}
      <div className="flex gap-2">
        <Button size="sm" icon={<Save />} disabled={!parent || !name.trim()} isLoading={mutation.isPending} onClick={save}>
          Save category
        </Button>
        <Button variant="secondary" size="sm" icon={<X />} onClick={() => done()}>
          Cancel
        </Button>
      </div>
    </fieldset>
  );
}
