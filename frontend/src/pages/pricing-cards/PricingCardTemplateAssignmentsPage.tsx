import { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/PageHeader';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import {
  AdminOnly, BackButton, ChangedMeanwhile, inputClass, LeaveDialog, ReadState, SaveProblem,
} from '../../features/pricing-card/components/config-parts';
import { usePricingCardTemplates } from '../../features/pricing-card/hooks/usePricingCardTemplates';
import { useShopProfile, useUpdateShopProfile } from '../../features/pricing-card/hooks/useShopProfile';
import { usePricingPresets } from '../../features/pricing/hooks/usePricingPresets';
import type { PricingPreset } from '../../features/pricing/types/pricing.types';
import { useAuth } from '../../hooks/useAuth';

type Assignments = Record<string, string | null>;

export function PricingCardTemplateAssignmentsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const show = params.get('show') ?? '';
  const profile = useShopProfile();
  const templates = usePricingCardTemplates(true);
  const presets = usePricingPresets({ isActive: true, pageSize: 100, sortBy: 'productType', sortOrder: 'asc' });
  const updateProfile = useUpdateShopProfile();
  const once = useSingleSubmit();

  const stored = profile.data?.categoryDefaultTemplates ?? {};
  const storedKey = JSON.stringify(stored);
  const [editing, setEditing] = useState(() => ({ key: storedKey, base: stored as Assignments, map: stored as Assignments }));
  // A newer profile fills only the product types nobody has changed here.
  if (profile.data && editing.key !== storedKey) {
    setEditing({ key: storedKey, base: stored, map: mergeAssignments(editing.map, editing.base, stored) });
  }
  const assignments = editing.map;
  const [changed, setChanged] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const dirty = profile.data ? !sameAssignments(assignments, stored) : false;
  const leave = useLeaveWarning(dirty);

  const categories = useMemo(
    () => assignmentCategories(profile.data?.categoryDefaultTemplates ?? {}, presets.data?.items ?? []),
    [presets.data?.items, profile.data?.categoryDefaultTemplates],
  );

  if (user?.role !== 'ADMIN') return <AdminOnly what="Template assignment" />;

  const address = (name: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(name, value); else next.delete(name);
    return next;
  }, { replace: true });
  const term = search.trim().toLowerCase();
  const rows = categories.filter((category) => (!term || category.toLowerCase().includes(term))
    && (show !== 'assigned' || Boolean(assignments[category])) && (show !== 'default' || !assignments[category]));

  const save = once(async () => {
    if (!dirty) return;
    setChanged(null); setProblem(null);
    try {
      const answer = await profile.refetch();
      if (answer.isError || !answer.data) throw answer.error;
      const fresh = answer.data.categoryDefaultTemplates ?? {};
      const merged = mergeAssignments(assignments, editing.base, fresh);
      const clashes = Object.keys(fresh).concat(Object.keys(editing.base)).filter((category) => {
        const [mine, before, now] = [assignments[category] ?? null, editing.base[category] ?? null, fresh[category] ?? null];
        return mine !== before && now !== before && now !== mine;
      });
      if (clashes.length) {
        const map = { ...merged, ...Object.fromEntries(clashes.map((category) => [category, fresh[category] ?? null])) };
        setEditing({ key: JSON.stringify(fresh), base: fresh, map });
        setChanged('An assignment');
        return;
      }
      await updateProfile.mutateAsync({ categoryDefaultTemplates: merged });
      toast.success('Template assignments updated');
    } catch (error) {
      setProblem(error);
    }
  });

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title="Template assignments" description="The template each product type prints with. A product with its own template keeps it."
        actions={<BackButton to="/pricing-cards/templates" leave={leave} />} />
      <LeaveDialog leave={leave} />
      <ReadState reads={[profile, templates, presets]} loading="Loading assignments…" />
      <ChangedMeanwhile what={changed} />
      <SaveProblem error={problem} />

      {categories.length > 0 && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-3">
          <label className="min-w-0 flex-1 text-sm text-slate-700">
            <span className="block text-xs font-semibold text-slate-500">Search</span>
            <input type="search" value={search} onChange={(event) => address('q', event.target.value)} placeholder="Product type" className={inputClass} />
          </label>
          <label className="text-sm text-slate-700">
            <span className="block text-xs font-semibold text-slate-500">Show</span>
            <select value={show} onChange={(event) => address('show', event.target.value)} className={inputClass}>
              <option value="">All product types</option>
              <option value="assigned">With their own template</option>
              <option value="default">Using the shop default</option>
            </select>
          </label>
        </div>
      )}

      {profile.data && presets.data && categories.length === 0 && (
        <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">No product types yet. Add a product type to a pricing preset first.</p>
      )}
      {categories.length > 0 && rows.length === 0 && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">No product types match.</p>}

      {rows.length > 0 && <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <table className="w-full table-fixed text-left text-sm">
          <thead className="bg-slate-100 text-xs font-semibold text-slate-700"><tr><th className="w-1/2 px-4 py-3">Product type</th><th className="px-4 py-3">Default template</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((category) => <tr key={category}>
              <td dir="auto" className="break-words px-4 py-3 font-medium text-slate-900">{category}</td>
              <td className="px-4 py-3">
                <select
                  aria-label={`Default template for ${category}`}
                  value={assignments[category] ?? ''}
                  onChange={(event) => setEditing((current) => ({ ...current, map: { ...current.map, [category]: event.target.value || null } }))}
                  className={inputClass}
                >
                  <option value="">Use shop default</option>
                  {(templates.data ?? []).map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
                  {assignments[category] && templates.data && !templates.data.some((template) => template.id === assignments[category])
                    && <option value={assignments[category]!}>(archived template)</option>}
                </select>
              </td>
            </tr>)}
          </tbody>
        </table>
      </section>}

      <div className="flex justify-end">
        <Button onClick={save} disabled={!dirty || updateProfile.isPending}>{updateProfile.isPending ? 'Saving…' : 'Save assignments'}</Button>
      </div>
    </div>
  );
}

/** Keeps the product types changed here and takes the newer value for all others. */
export function mergeAssignments(mine: Assignments, base: Assignments, next: Assignments): Assignments {
  const changed = Object.keys(mine).filter((category) => (mine[category] ?? null) !== (base[category] ?? null));
  return { ...next, ...Object.fromEntries(changed.map((category) => [category, mine[category]!])) };
}

export function assignmentCategories(assignments: Assignments, presets: Pick<PricingPreset, 'productType'>[]): string[] {
  return [...new Set([
    ...Object.keys(assignments),
    ...presets.flatMap((preset) => preset.productType?.trim() ? [preset.productType.trim()] : []),
  ])].sort((left, right) => left.localeCompare(right, 'en', { sensitivity: 'base' }));
}

export function sameAssignments(left: Assignments, right: Assignments): boolean {
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])];
  return keys.every((key) => (left[key] ?? null) === (right[key] ?? null));
}
