import { useMemo, useState, type ChangeEvent } from 'react';
import { Palette, Plus, Sparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { ConfirmPopup } from '../../components/ui/ConfirmPopup';
import { PageHeader } from '../../components/ui/PageHeader';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { useProductBrands } from '../../features/products/hooks/useProducts';
import {
  useArchiveBrandLogo,
  useBrandLogos,
  useCreateBrandLogo,
  useUpdateBrandLogo,
} from '../../features/pricing-card/hooks/useBrandLogos';
import {
  AdminOnly, BackButton, ChangedMeanwhile, clashingFields, FieldProblem, fileToBase64, imageFileProblem,
  inputClass, LeaveDialog, mergeUntouched, ReadState, SafeImage, SaveProblem,
} from '../../features/pricing-card/components/config-parts';
import type { BrandLogo, BrandLogoInput } from '../../features/pricing-card/types/pricing-card.types';
import { useAuth } from '../../hooks/useAuth';

const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

interface DraftLogo {
  displayName: string;
  canonicalName: string;
  /** A newly picked image; empty keeps the stored one. */
  dataBase64: string;
  mimeType: string;
  /** The stored image when this draft was opened. */
  stored: string;
}

const emptyDraft: DraftLogo = { displayName: '', canonicalName: '', dataBase64: '', mimeType: '', stored: '' };
const draftOf = (logo: BrandLogo): DraftLogo => ({ ...emptyDraft, displayName: logo.displayName, canonicalName: logo.canonicalName, stored: logo.logoDataUrl ?? '' });
const sameDraft = (a: DraftLogo, b: DraftLogo) => (Object.keys(a) as Array<keyof DraftLogo>).every((key) => a[key] === b[key]);
const compact = (name: string) => name.trim().toLowerCase().replace(/\s+/g, '');

/** What an edit sends: the server needs an image every time, so the stored one goes back unchanged. */
export function updateLogoInput(draft: DraftLogo, existing: Pick<BrandLogo, 'canonicalName' | 'logoDataUrl' | 'logoMimeType'>): BrandLogoInput {
  return {
    displayName: draft.displayName.trim(),
    canonicalName: draft.canonicalName.trim() || existing.canonicalName,
    dataBase64: draft.dataBase64 || (existing.logoDataUrl?.split(',')[1] ?? ''),
    mimeType: (draft.dataBase64 ? draft.mimeType : existing.logoMimeType) as BrandLogoInput['mimeType'],
  };
}

export function BrandLogosPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const selectedId = params.get('logo') ?? 'new';
  const logos = useBrandLogos(false);
  const brands = useProductBrands();
  const create = useCreateBrandLogo();
  const update = useUpdateBrandLogo();
  const archive = useArchiveBrandLogo();
  const once = useSingleSubmit();

  const selected = logos.data?.find((logo) => logo.id === selectedId);
  // A new logo opened from a brand's chip starts with that brand's name; that alone is nothing typed.
  const [seed, setSeed] = useState('');
  const source = selected ? draftOf(selected) : { ...emptyDraft, displayName: seed };
  const key = selected?.id ?? 'new';
  const [editing, setEditing] = useState(() => ({ key, base: source, draft: source, round: 0 }));
  if (editing.key !== key) setEditing({ key, base: source, draft: source, round: editing.round + 1 });
  else if (!sameDraft(editing.base, source)) setEditing({ ...editing, base: source, draft: mergeUntouched(editing.draft, editing.base, source) });
  const { draft, base } = editing;
  const [fileProblem, setFileProblem] = useState('');
  const [changed, setChanged] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [archiving, setArchiving] = useState(false);
  const dirty = !sameDraft(draft, base);
  const leave = useLeaveWarning(dirty);

  const missing = useMemo(() => topMissingBrands(brands.data ?? [], logos.data ?? []), [brands.data, logos.data]);

  if (user?.role !== 'ADMIN') return <AdminOnly what="Brand logos" />;

  const address = (name: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(name, value); else next.delete(name);
    return next;
  }, { replace: true });
  const open = (id: string, brand = '') => leave.ask(() => {
    setChanged(null); setProblem(null); setFileProblem('');
    const next = { ...emptyDraft, displayName: brand };
    setSeed(id === 'new' ? brand : '');
    // What was typed is dropped; moving to another logo fills the form from it above.
    setEditing((current) => current.key === 'new' && id === 'new'
      ? { key: 'new', base: next, draft: next, round: current.round + 1 }
      : { ...current, draft: current.base, round: current.round + 1 });
    address('logo', id === 'new' ? '' : id);
  });
  const set = (patch: Partial<DraftLogo>) => setEditing((current) => ({ ...current, draft: { ...current.draft, ...patch } }));

  const term = search.trim().toLowerCase();
  const all = logos.data ?? [];
  const shown = all.filter((logo) => !term || `${logo.displayName} ${logo.canonicalName}`.toLowerCase().includes(term));
  const nameProblem = draft.displayName.trim() ? '' : 'Enter the brand name';
  const needsImage = !draft.dataBase64 && !(selected && selected.logoDataUrl);
  const invalid = Boolean(nameProblem) || needsImage;
  const archivedMatch = (problem as { response?: { data?: { error?: { code?: string } } } } | null)?.response?.data?.error?.code === 'BRAND_ARCHIVED'
    ? all.find((logo) => !logo.isActive && [draft.canonicalName, draft.displayName].some((name) => name && compact(name) === compact(logo.canonicalName)))
    : undefined;

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    setFileProblem('');
    set({ dataBase64: '', mimeType: '' });
    const file = event.target.files?.[0];
    if (!file) return;
    const wrong = imageFileProblem(file, LOGO_TYPES);
    if (wrong) { setFileProblem(wrong); return; }
    void fileToBase64(file).then(
      (dataBase64) => set({ dataBase64, mimeType: file.type }),
      () => setFileProblem('This file could not be read.'),
    );
  };

  const save = once(async () => {
    if (invalid) return;
    setChanged(null); setProblem(null);
    try {
      if (selected) {
        const answer = await logos.refetch();
        if (answer.isError || !answer.data) throw answer.error;
        const now = answer.data.find((logo) => logo.id === selected.id);
        if (!now) { setProblem('This brand logo no longer exists.'); return; }
        const fresh = draftOf(now);
        const clashes = clashingFields(draft, base, fresh);
        const imageClash = Boolean(draft.dataBase64) && fresh.stored !== base.stored;
        if (clashes.length || imageClash) {
          setEditing((current) => ({ key: selected.id, base: fresh, round: current.round + 1, draft: { ...mergeUntouched(draft, base, fresh), ...Object.fromEntries(clashes.map((name) => [name, fresh[name]])) } }));
          setChanged('This brand logo');
          return;
        }
        await update.mutateAsync({ id: selected.id, input: updateLogoInput(mergeUntouched(draft, base, fresh), now) });
      } else {
        await create.mutateAsync({
          attachToProductBrand: true,
          displayName: draft.displayName.trim(),
          canonicalName: draft.canonicalName.trim() || undefined,
          dataBase64: draft.dataBase64, mimeType: draft.mimeType as BrandLogoInput['mimeType'],
        });
      }
      toast.success('Brand logo saved');
      setSeed('');
      setEditing((current) => selected
        ? { ...current, base: { ...current.draft, dataBase64: '', mimeType: '' }, draft: { ...current.draft, dataBase64: '', mimeType: '' }, round: current.round + 1 }
        : { ...current, base: emptyDraft, draft: emptyDraft, round: current.round + 1 });
    } catch (error) {
      setProblem(error);
    }
  });

  const archiveLogo = once(async () => {
    setArchiving(false);
    if (!selected) return;
    setProblem(null);
    try {
      await archive.mutateAsync({ id: selected.id });
      toast.success('Brand logo archived');
      setEditing((current) => ({ ...current, draft: current.base }));
      address('logo', '');
    } catch (error) {
      setProblem(error);
    }
  });

  const pending = create.isPending || update.isPending || archive.isPending;
  const preview = draft.dataBase64 ? `data:${draft.mimeType};base64,${draft.dataBase64}` : selected?.logoDataUrl;

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader title="Brand logos" description="A logo prints at the top of the price card of every product of that brand. Without one the brand name prints as text."
        actions={<><BackButton to="/pricing-cards" leave={leave} /><Button icon={<Plus />} onClick={() => open('new')}>Add logo</Button></>} />
      <LeaveDialog leave={leave} />
      {archiving && <ConfirmPopup title="Archive this logo?" message={`Price cards of "${base.displayName}" will print the brand name as text.`} onCancel={() => setArchiving(false)} onConfirm={() => void archiveLogo()} />}
      <ReadState reads={[logos, brands]} loading="Loading brand logos…" />
      {selectedId !== 'new' && logos.data && !selected && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">That brand logo no longer exists.</p>}

      {logos.data && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <section aria-label="Brand logo catalog" className="min-w-0 space-y-3">
            {missing.length > 0 && (
              <aside className="rounded-xl border border-amber-200 bg-amber-50 p-3" aria-label="Brands missing logos">
                <div className="flex items-center gap-2 pb-2 text-sm font-semibold text-amber-900"><Sparkles className="h-4 w-4" /> Brands with products but no logo</div>
                <ul className="flex flex-wrap gap-2">
                  {missing.map((brand) => (
                    <li key={brand.canonical} className="min-w-0 max-w-full">
                      <button type="button" onClick={() => open(all.find((logo) => compact(logo.canonicalName) === compact(brand.displayName))?.id ?? 'new', brand.displayName)}
                        className="inline-flex max-w-full items-center gap-2 rounded-full border border-amber-300 bg-white px-3 py-1 text-left text-xs text-amber-900 hover:bg-amber-100">
                        <Plus className="h-3 w-3 shrink-0" /> <span className="min-w-0 break-words" dir="auto">{brand.displayName}</span>
                        <span className="text-[10px] text-amber-700">×{brand.productCount}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>
            )}

            <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-800"><Palette className="h-4 w-4 text-slate-500" /> Catalog</div>
              <input type="search" aria-label="Search logos" value={search} onChange={(event) => address('q', event.target.value)} placeholder="Search by brand" className={inputClass} />
              {shown.length === 0 && <p className="p-3 text-sm text-slate-500">{all.length ? 'No brand logos match the search.' : 'No brand logos yet. Add the first one in the form.'}</p>}
              <ul className="grid max-h-[70vh] grid-cols-2 gap-2 overflow-y-auto p-1">
                {shown.map((logo) => (
                  <li key={logo.id} className="min-w-0">
                    <button type="button" onClick={() => open(logo.id)} aria-pressed={selected?.id === logo.id}
                      className={`flex h-full w-full flex-col items-center gap-2 rounded-lg border p-3 text-center text-xs transition ${selected?.id === logo.id ? 'border-brand-500 ring-2 ring-brand-200' : 'border-slate-200 hover:border-slate-300'} ${logo.isActive ? 'bg-white' : 'bg-slate-50 opacity-70'}`}>
                      {logo.logoDataUrl
                        ? <SafeImage src={logo.logoDataUrl} alt={`${logo.displayName} logo`} className="h-8 max-w-full object-contain" />
                        : <span className="text-[11px] text-slate-400">No image</span>}
                      <span className="w-full break-words font-medium text-slate-900" dir="auto">{logo.displayName}</span>
                      <span className="w-full break-words font-mono text-[10px] text-slate-500">{logo.canonicalName}</span>
                      {!logo.isActive && <span className="text-[10px] text-amber-700">Archived</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section aria-label="Brand logo editor" className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-lg font-semibold text-slate-900">{selected ? 'Edit brand logo' : 'New brand logo'}</h2>
            {selected && !selected.isActive && <p className="text-sm text-amber-700">This logo is archived. Saving brings it back.</p>}
            <ChangedMeanwhile what={changed} />
            <SaveProblem error={problem} />
            {archivedMatch && <Button variant="secondary" onClick={() => open(archivedMatch.id)}>Open the archived brand</Button>}
            <div className="grid gap-3 md:grid-cols-2">
              <label className="space-y-1 text-sm text-slate-700"><span className="block font-medium">Display name</span>
                <input type="text" dir="auto" value={draft.displayName} onChange={(event) => set({ displayName: event.target.value })} maxLength={120} className={inputClass} aria-invalid={dirty && Boolean(nameProblem)} />
                <FieldProblem message={dirty ? nameProblem : ''} />
              </label>
              <label className="space-y-1 text-sm text-slate-700"><span className="block font-medium">Matching name (optional)</span>
                <input type="text" value={draft.canonicalName} onChange={(event) => set({ canonicalName: event.target.value.toLowerCase() })} maxLength={120} className={`${inputClass} font-mono`} placeholder="from display name" />
                <span className="block text-xs text-slate-500">Must match the brand written on the products.</span>
              </label>
            </div>

            <div className="flex flex-wrap items-start gap-6">
              <figure className="flex h-24 w-40 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 p-1 text-center">
                {preview ? <SafeImage src={preview} alt="Brand logo preview" className="max-h-full max-w-full" /> : <span className="text-xs text-slate-400">No logo</span>}
              </figure>
              <div className="min-w-0 flex-1 space-y-2">
                <input key={editing.round} type="file" aria-label="Logo file" accept={LOGO_TYPES.join(',')} onChange={onFile} className="block max-w-full text-sm" />
                <p className="text-xs text-slate-500">PNG, JPEG, WEBP or GIF, up to 512 KB.{selected?.logoDataUrl ? ' Choose nothing to keep the current image.' : ''}</p>
                <FieldProblem message={fileProblem || (needsImage && dirty ? 'Choose an image' : '')} />
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-3">
              {selected?.isActive && <Button variant="secondary" onClick={() => setArchiving(true)} disabled={pending}>Archive</Button>}
              <Button onClick={save} disabled={pending || invalid || (!dirty && selected?.isActive !== false)}>{pending ? 'Saving…' : selected ? 'Save changes' : 'Create logo'}</Button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export interface BrandCoverage {
  canonical: string;
  displayName: string;
  productCount: number;
}

export function topMissingBrands(
  productBrands: Array<{ canonical: string; productCount: number; spellings?: string[] }>,
  logos: Array<{ canonicalName: string; hasLogo?: boolean; isActive?: boolean }>,
  limit = 10,
): BrandCoverage[] {
  // Product brands keep the case they were typed in; logo names do not. A catalog
  // row without a picture, or an archived one, prints no logo.
  const covered = new Set(logos.filter((logo) => logo.hasLogo !== false && logo.isActive !== false).map((logo) => compact(logo.canonicalName)));
  const missing: BrandCoverage[] = [];
  for (const brand of productBrands) {
    if (!brand.productCount || covered.has(compact(brand.canonical))) continue;
    const displayName = brand.spellings?.[0] ?? brand.canonical;
    missing.push({ canonical: brand.canonical, displayName, productCount: brand.productCount });
  }
  return missing.sort((a, b) => b.productCount - a.productCount).slice(0, limit);
}
