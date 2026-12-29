import { useMemo, useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import DOMPurify from 'isomorphic-dompurify';
import toast from 'react-hot-toast';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { ConfirmPopup } from '../../components/ui/ConfirmPopup';
import { PageHeader } from '../../components/ui/PageHeader';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import {
  useArchiveFeatureIcon,
  useCreateFeatureIcon,
  useFeatureIcons,
  useUpdateFeatureIcon,
} from '../../features/pricing-card/hooks/useFeatureIcons';
import { Features } from '../../features/pricing-card/components/blocks/Features';
import {
  AdminOnly, BackButton, ChangedMeanwhile, clashingFields, FieldProblem, inputClass, LeaveDialog,
  mergeUntouched, NumberInput, ReadState, SaveProblem, useFieldProblems,
} from '../../features/pricing-card/components/config-parts';
import type { FeatureIconInput, PricingCardFeatureIcon } from '../../features/pricing-card/types/pricing-card.types';
import { useAuth } from '../../hooks/useAuth';

const emptyDraft: DraftIcon = {
  code: '', label: '', category: '', svg: '', sortOrder: 0, isActive: true,
};

interface DraftIcon {
  code: string;
  label: string;
  category: string;
  svg: string;
  sortOrder: number;
  isActive: boolean;
}

const draftOf = (icon: PricingCardFeatureIcon): DraftIcon => ({
  code: icon.code, label: icon.label, category: icon.category ?? '', svg: icon.svg, sortOrder: icon.sortOrder, isActive: icon.isActive,
});
const sameDraft = (a: DraftIcon, b: DraftIcon) => (Object.keys(a) as Array<keyof DraftIcon>).every((key) => a[key] === b[key]);

/** What is wrong with each field, by the server's own limits. */
export function iconProblems(draft: DraftIcon, takenCodes: string[]) {
  const code = draft.code.trim();
  const svg = draft.svg.trim();
  return {
    code: !code ? 'Enter a code'
      : !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(code) || code.length > 80 ? 'Use small letters and digits, joined by hyphens'
        : takenCodes.includes(code) ? 'Another icon already uses this code' : '',
    label: draft.label.trim() ? '' : 'Enter a label',
    svg: !svg ? 'Paste the SVG code'
      : !/<svg[\s>]/i.test(svg) ? 'This is not SVG code: it needs an <svg> tag'
        : /<\s*script\b/i.test(svg) ? 'Scripts are not allowed in an icon'
          : new TextEncoder().encode(svg).length > 8 * 1024 ? 'The SVG must be 8 KB or smaller' : '',
  };
}

export function FeatureIconsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const activeOnly = params.get('active') === '1';
  const category = params.get('cat') ?? '';
  const search = params.get('q') ?? '';
  const selectedId = params.get('icon') ?? 'new';
  // The whole catalog is small and read once; the filters work on it here.
  const icons = useFeatureIcons(false);
  const create = useCreateFeatureIcon();
  const update = useUpdateFeatureIcon();
  const archive = useArchiveFeatureIcon();
  const once = useSingleSubmit();
  const numbers = useFieldProblems();

  const selected = icons.data?.find((icon) => icon.id === selectedId);
  const source = selected ? draftOf(selected) : emptyDraft;
  const key = selected?.id ?? 'new';
  const [editing, setEditing] = useState(() => ({ key, base: source, draft: source, round: 0 }));
  if (editing.key !== key) setEditing({ key, base: source, draft: source, round: editing.round + 1 });
  else if (!sameDraft(editing.base, source)) setEditing({ ...editing, base: source, draft: mergeUntouched(editing.draft, editing.base, source) });
  const { draft, base } = editing;
  const [changed, setChanged] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [archiving, setArchiving] = useState(false);
  const dirty = !sameDraft(draft, base);
  const leave = useLeaveWarning(dirty);

  const all = icons.data ?? [];
  const categories = useMemo(() => uniqueCategories(icons.data ?? []), [icons.data]);
  const term = search.trim().toLowerCase();
  const shown = all.filter((icon) => (!activeOnly || icon.isActive) && (!category || icon.category === category)
    && (!term || `${icon.label} ${icon.code}`.toLowerCase().includes(term)));

  if (user?.role !== 'ADMIN') return <AdminOnly what="Feature icons" />;

  const address = (name: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(name, value); else next.delete(name);
    return next;
  }, { replace: true });
  const open = (id: string) => leave.ask(() => {
    setChanged(null); setProblem(null);
    setEditing((current) => ({ ...current, draft: current.base, round: current.round + 1 }));
    address('icon', id === 'new' ? '' : id);
  });
  const set = <K extends keyof DraftIcon>(name: K, value: DraftIcon[K]) =>
    setEditing((current) => ({ ...current, draft: { ...current.draft, [name]: value } }));

  const problems = iconProblems(draft, all.filter((icon) => icon.id !== selected?.id).map((icon) => icon.code));
  const invalid = numbers.any || Object.values(problems).some(Boolean);
  /** A field nobody has touched is not shown as wrong. */
  const said = (name: 'code' | 'label' | 'svg') => draft[name] !== base[name] ? problems[name] : '';

  const save = once(async () => {
    if (invalid) return;
    setChanged(null); setProblem(null);
    try {
      let next = draft;
      if (selected) {
        const answer = await icons.refetch();
        if (answer.isError || !answer.data) throw answer.error;
        const now = answer.data.find((icon) => icon.id === selected.id);
        if (!now) { setProblem('This icon no longer exists.'); return; }
        const fresh = draftOf(now);
        const clashes = clashingFields(draft, base, fresh);
        if (clashes.length) {
          setEditing((current) => ({ key: selected.id, base: fresh, round: current.round + 1, draft: { ...mergeUntouched(draft, base, fresh), ...Object.fromEntries(clashes.map((name) => [name, fresh[name]])) } }));
          setChanged('This icon');
          return;
        }
        next = mergeUntouched(draft, base, fresh);
      }
      const input: FeatureIconInput = {
        code: next.code.trim(), label: next.label.trim(),
        category: next.category.trim() === '' ? null : next.category.trim(),
        svg: next.svg.trim(), sortOrder: next.sortOrder, isActive: next.isActive,
      };
      if (selected) await update.mutateAsync({ id: selected.id, input });
      else await create.mutateAsync(input);
      toast.success('Feature icon saved');
      setEditing((current) => selected
        ? { ...current, base: current.draft }
        : { ...current, base: emptyDraft, draft: emptyDraft, round: current.round + 1 });
    } catch (error) {
      setProblem(error);
    }
  });

  const archiveIcon = once(async () => {
    setArchiving(false);
    if (!selected) return;
    setProblem(null);
    try {
      await archive.mutateAsync({ id: selected.id });
      toast.success('Feature icon archived');
      setEditing((current) => ({ ...current, draft: current.base }));
      address('icon', '');
    } catch (error) {
      setProblem(error);
    }
  });

  const pending = create.isPending || update.isPending || archive.isPending;

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Feature icons" description="The icons a price card can show beside its features."
        actions={<><BackButton to="/pricing-cards" leave={leave} /><Button icon={<Plus />} onClick={() => open('new')}>Add icon</Button></>} />
      <LeaveDialog leave={leave} />
      {archiving && <ConfirmPopup title="Archive this icon?" message={`"${base.label}" will stop appearing on every price card that uses it.`} onCancel={() => setArchiving(false)} onConfirm={() => void archiveIcon()} />}

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <label className="min-w-0 flex-1 text-sm text-slate-700">
          <span className="block text-xs font-semibold text-slate-500">Search</span>
          <input type="search" value={search} onChange={(event) => address('q', event.target.value)} placeholder="Label or code" className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">
          <span className="block text-xs font-semibold text-slate-500">Category</span>
          <select value={category} onChange={(event) => address('cat', event.target.value)} className={inputClass}>
            <option value="">All</option>
            {categories.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm text-slate-700"><input type="checkbox" checked={activeOnly} onChange={(event) => address('active', event.target.checked ? '1' : '')} /> Active only</label>
      </div>

      <ReadState reads={[icons]} loading="Loading icons…" />
      {selectedId !== 'new' && icons.data && !selected && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">That icon no longer exists.</p>}

      {icons.data && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <section aria-label="Icon catalog" className="rounded-xl border border-slate-200 bg-white p-3">
            {shown.length === 0 && <p className="p-4 text-sm text-slate-500">{all.length ? 'No icons match. Clear the search or a filter.' : 'No icons yet. Add the first one in the form.'}</p>}
            <ul className="grid max-h-[70vh] grid-cols-2 gap-3 overflow-y-auto p-1 xl:grid-cols-3">
              {shown.map((icon) => (
                <li key={icon.id} className="min-w-0">
                  <button type="button" onClick={() => open(icon.id)} aria-pressed={selected?.id === icon.id}
                    className={`flex h-full w-full flex-col items-center gap-2 rounded-lg border p-3 text-center text-sm transition ${selected?.id === icon.id ? 'border-brand-500 ring-2 ring-brand-200' : 'border-slate-200 hover:border-slate-300'} ${icon.isActive ? 'bg-white' : 'bg-slate-50 opacity-70'}`}>
                    <span className="feature-icon-preview inline-block h-10 w-10 text-slate-700" aria-hidden dangerouslySetInnerHTML={{ __html: icon.svg }} />
                    <span className="w-full break-words font-medium text-slate-900" dir="auto">{icon.label}</span>
                    <span className="w-full break-words font-mono text-[11px] text-slate-500">{icon.code}</span>
                    {icon.category && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">{icon.category}</span>}
                    {!icon.isActive && <span className="text-[11px] text-amber-700">Archived</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label="Icon editor" className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-slate-500" /><h2 className="text-lg font-semibold text-slate-900">{selected ? 'Edit feature icon' : 'New feature icon'}</h2></div>
            <ChangedMeanwhile what={changed} />
            <SaveProblem error={problem} />
            <div className="grid gap-3 md:grid-cols-2">
              <label className="space-y-1 text-sm text-slate-700"><span className="block font-medium">Code</span>
                <input type="text" value={draft.code} onChange={(event) => set('code', event.target.value.toLowerCase())} placeholder="dolby-vision" className={inputClass + ' font-mono'} maxLength={80} disabled={Boolean(selected)} aria-invalid={Boolean(said('code'))} />
                <span className="block text-xs text-slate-500">Cannot be changed after saving.</span>
                <FieldProblem message={said('code')} />
              </label>
              <label className="space-y-1 text-sm text-slate-700"><span className="block font-medium">Label</span>
                <input type="text" dir="auto" value={draft.label} onChange={(event) => set('label', event.target.value)} maxLength={100} className={inputClass} aria-invalid={Boolean(said('label'))} />
                <FieldProblem message={said('label')} />
              </label>
              <label className="space-y-1 text-sm text-slate-700"><span className="block font-medium">Category</span>
                <input type="text" value={draft.category} onChange={(event) => set('category', event.target.value)} maxLength={80} className={inputClass} placeholder="tv, appliance, power…" />
              </label>
              <label className="space-y-1 text-sm text-slate-700"><span className="block font-medium">Sort order</span>
                <NumberInput key={editing.round} name="Sort order" min={0} max={10000} integer value={draft.sortOrder} onValue={(value) => set('sortOrder', value ?? 0)} onProblem={numbers.report} />
              </label>
              <label className="space-y-1 text-sm text-slate-700 md:col-span-2"><span className="block font-medium">SVG source</span>
                <textarea value={draft.svg} onChange={(event) => set('svg', event.target.value)} rows={7} className={`${inputClass} font-mono text-xs`} placeholder="<svg viewBox='0 0 24 24' fill='currentColor'>…</svg>" aria-invalid={Boolean(said('svg'))} />
                <FieldProblem message={said('svg')} />
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 md:col-span-2"><input type="checkbox" checked={draft.isActive} onChange={(event) => set('isActive', event.target.checked)} /> Active</label>
            </div>

            <FeatureIconCardPreview code={draft.code} label={draft.label} svg={draft.svg} />

            <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-3">
              {selected && base.isActive && <Button variant="secondary" onClick={() => setArchiving(true)} disabled={pending}>Archive</Button>}
              <Button onClick={save} disabled={pending || invalid || !dirty}>{pending ? 'Saving…' : selected ? 'Save changes' : 'Create icon'}</Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export function FeatureIconCardPreview({ code, label, svg }: Pick<DraftIcon, 'code' | 'label' | 'svg'>) {
  const previewSvg = svg.trim() ? sanitizePreviewSvg(svg) : '';
  return (
    <figure aria-label="Try in card preview" className="space-y-2 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3">
      <figcaption>
        <span className="block text-sm font-semibold text-slate-700">Try in card</span>
        <span className="text-xs text-slate-500">Live 5 mm feature-mark preview. The server may reject unsafe SVG on save.</span>
      </figcaption>
      <div className="feature-icon-card-preview">
        <Features
          features={[{
            iconCode: code.trim() || 'preview',
            label: label.trim() || 'Feature label',
            position: 0,
            ...(previewSvg ? { iconSvg: previewSvg } : {}),
          }]}
          layout="row"
          showLabels
          showValues={false}
        />
      </div>
    </figure>
  );
}

export function sanitizePreviewSvg(svg: string): string {
  return DOMPurify.sanitize(svg.trim(), {
    USE_PROFILES: { svg: true },
    FORBID_TAGS: ['script', 'foreignObject'],
    FORBID_ATTR: ['style'],
  }).trim();
}

export function uniqueCategories(icons: Array<Pick<PricingCardFeatureIcon, 'category'>>): string[] {
  const set = new Set<string>();
  for (const icon of icons) if (icon.category) set.add(icon.category);
  return Array.from(set).sort();
}

export function errorMessage(error: unknown): string | null {
  if (typeof error === 'object' && error) {
    const data = (error as { response?: { data?: { message?: string; error?: { message?: string } } } }).response?.data;
    return data?.error?.message ?? data?.message ?? null;
  }
  return null;
}
