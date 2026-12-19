import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCategoryMutation, type Category } from './categories';

export function ParentWarning({ parent }: { parent: Category }) {
  return <p role="alert" className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
    Adding a child prevents new assignments to {parent.name}. Its {parent.productCount} products will stay there.{' '}
    <Link target="_blank" rel="noopener" className="underline" to={'/products?categoryId=' + encodeURIComponent(parent.id)}>Move products first (opens a new tab)</Link>
  </p>;
}

export function AddCategory({ rows, onCreated }: { rows: Category[]; onCreated: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  return open ? <InlineEditor rows={rows} done={id => { setOpen(false); if (id) onCreated(id); }} /> :
    <button type="button" className="mt-2 text-sm font-semibold text-brand-700" onClick={() => setOpen(true)}>Add category</button>;
}

function InlineEditor({ rows, done }: { rows: Category[]; done: (id?: string) => void }) {
  const mutation = useCategoryMutation();
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const parent = rows.find(row => row.id === parentId);
  const save = () => mutation.mutate({ input: { name: name.trim(), parentId, isActive: true } }, { onSuccess: row => done(row.id) });
  return <fieldset disabled={mutation.isPending} className="mt-2 space-y-2 rounded-lg border bg-slate-50 p-3 text-sm">
    <select aria-label="New category parent" value={parentId} onChange={e => setParentId(e.target.value)} className="w-full rounded border p-2">
      <option value="">Choose family or sub-family…</option>
      {rows.filter(row => row.level < 3 && row.isActive && (!row.parentId || rows.some(p => p.id === row.parentId && p.isActive))).map(row =>
        <option key={row.id} value={row.id}>{row.path}</option>)}
    </select>
    {parent && parent.productCount > 0 && <ParentWarning parent={parent}/>}
    <input aria-label="New category name" placeholder="Category name" className="w-full rounded border p-2" value={name} maxLength={120}
      onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (parent && name.trim()) save(); } }} />
    {mutation.isError && <p role="alert">Unable to save category. Check for a duplicate name.</p>}
    <button className="mr-4 font-semibold text-brand-700 disabled:opacity-50" type="button" disabled={!parent || !name.trim()} onClick={save}>Save category</button>
    <button type="button" onClick={() => done()}>Cancel</button>
  </fieldset>;
}
