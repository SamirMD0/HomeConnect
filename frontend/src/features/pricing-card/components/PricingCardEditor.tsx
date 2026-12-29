import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Save } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { PageHeader } from '../../../components/ui/PageHeader';
import { useLeaveWarning } from '../../../components/ui/useLeaveWarning';
import { SaveError } from '../../treasury/extras-page';
import { ChangedMeanwhile, clashingFields, LeaveDialog, mergeUntouched, NumberInput, ReadState, useFieldProblems } from './config-parts';
import { useAuth } from '../../../hooks/useAuth';
import { useProduct, useUpdateProduct } from '../../products/hooks/useProducts';
import type { ProductSpecification } from '../../products/types/product.types';
import { hasCompleteDimensions, isDimensionLabel } from '../../products/utils/dimension-specification';
import { CanonicalSpecEditor } from './CanonicalSpecEditor';
import { FeatureHighlightPicker } from './FeatureHighlightPicker';
import { brandLogoUrlOf } from './PricingCard';
import { PricingCardPage } from './PricingCardPage';
import { pricingCardKeys, usePricingCard } from '../hooks/usePricingCard';
import { pricingCardTemplateKeys } from '../hooks/usePricingCardTemplates';
import { useShopProfile } from '../hooks/useShopProfile';
import type { PricingCardFeature, PricingCardTemplate } from '../types/pricing-card.types';
import { PricingCardTemplateConfigZ } from '../schema/template-config.z';
import { useSingleSubmit } from '../../../components/ui/useSingleSubmit';
import { readOverrides, writeOverrides, applyOverridesTo, type PricingCardOverrides } from '../overrides/pricing-card-overrides';
import { parseDimensionsFromSpecs, resolveSpecsForTemplate } from '../utils/spec-catalog';

interface PricingCardEditorProps {
  onClose: () => void;
  productId: string;
  /** Where this person's tweaks for this product are kept. */
  overrideKey: string;
  template: PricingCardTemplate | undefined;
  validUntil: string;
  features: PricingCardFeature[];
  /** The icons chosen for this print run; null is the template's own choice. */
  selectedFeatures: string[] | null;
  /** Called on Save only, so Cancel leaves the card as it was. */
  onFeaturesSaved: (codes: string[] | null) => void;
  onOverridesSaved?: (overrides: PricingCardOverrides) => void;
}

/**
 * The full page where a product's card data and this computer's card tweaks are
 * edited, opened from its pricing card page at `?edit=1`.
 *
 * Product data is saved through the same update endpoint the Product form uses.
 * Template tweaks are per-product overrides kept in sessionStorage, never written
 * to the shared template row. The preview draws the card with the same data,
 * logo and price code the print uses.
 */
export function PricingCardEditor({
  onClose, productId, overrideKey, template, validUntil,
  features, selectedFeatures, onFeaturesSaved,
  onOverridesSaved,
}: PricingCardEditorProps) {
  const isAdmin = useAuth().user?.role === 'ADMIN';
  const product = useProduct(productId);
  const update = useUpdateProduct();
  const profile = useShopProfile();
  const queryClient = useQueryClient();
  const [icons, setIcons] = useState(selectedFeatures);
  const iconCodes = icons ?? features.map(({ iconCode }) => iconCode);
  const iconsDirty = JSON.stringify(icons) !== JSON.stringify(selectedFeatures);
  const card = usePricingCard(productId, { templateId: template?.id ?? '', validUntil, includePriceCode: true, featureCodes: icons ?? undefined });

  const [name, setName] = useState('');
  const [model, setModel] = useState('');
  const [specifications, setSpecifications] = useState<ProductSpecification[]>([]);
  const [specificationNotes, setSpecificationNotes] = useState('');
  const [overrides, setOverrides] = useState<PricingCardOverrides>(() => readOverrides(overrideKey));
  const [conflict, setConflict] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState<typeof product.data>(undefined);
  const fields = useFieldProblems();

  useEffect(() => {
    // Seeded once; a later refresh must not replace what is being typed.
    if (!product.data || loaded) return;
    setLoaded(product.data);
    setName(product.data.name);
    setModel(product.data.model);
    setSpecifications(product.data.specifications ?? []);
    setSpecificationNotes(product.data.specificationNotes ?? '');
  }, [product.data, loaded]);

  const tweaked = template ? applyOverridesTo(template, overrides) : null;
  const tweakProblem = tweaked && !PricingCardTemplateConfigZ.safeParse(tweaked.config).success ? 'One of the card settings is out of range.' : '';
  const previewTemplate = tweaked && !tweakProblem ? tweaked : template ?? null;

  const typed: Words = { name: name.trim(), model: model.trim(), specifications: JSON.stringify(cleanRows(specifications)), notes: specificationNotes.trim() };
  const base = loaded ? wordsOf(loaded) : null;
  const productDataDirty = Boolean(base && changedWords(typed, base).length);
  const overridesDirty = JSON.stringify(overrides) !== JSON.stringify(readOverrides(overrideKey));
  const [done, setDone] = useState(false);
  const leave = useLeaveWarning(!done && (productDataDirty || overridesDirty || iconsDirty));
  const nameProblem = loaded && !name.trim() ? 'Enter the product name' : '';
  const modelProblem = loaded && !model.trim() ? 'Enter the model' : '';
  const dimensionProblem = specifications.some((row) => isDimensionLabel(row.label) && !hasCompleteDimensions(row.value))
    ? 'Enter width, height, and depth for Dimensions' : '';

  const setOverride = <K extends keyof PricingCardOverrides>(key: K, value: PricingCardOverrides[K]) => {
    setOverrides((current) => {
      const next = { ...current };
      if (value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
  };
  const setConfigOverride = (path: string, value: unknown) => {
    setOverrides((current) => {
      const nextConfig = { ...(current.config ?? {}) } as Record<string, unknown>;
      writeAt(nextConfig, path, value);
      return { ...current, config: nextConfig as PricingCardOverrides['config'] };
    });
  };

  const canSave = (productDataDirty || overridesDirty || iconsDirty) && !saving && !fields.any && !tweakProblem && !nameProblem && !modelProblem && !dimensionProblem;
  const finish = (message: string | null) => {
    writeOverrides(overrideKey, overrides);
    onOverridesSaved?.(overrides);
    if (iconsDirty) onFeaturesSaved(icons);
    setDone(true);
    if (message) toast.success(message);
    onClose();
  };

  const save = async () => {
    if (!canSave) return;
    if (!productDataDirty || !base) { finish('Card changes saved for this product'); return; }
    setSaving(true);
    setConflict(null);
    try {
      const saved = (await product.refetch()).data;
      const fresh = saved ? wordsOf(saved) : base;
      // Only a field both people changed needs a look; everything else typed here stays.
      const clashes = clashingFields(typed, base, fresh);
      if (saved && clashes.length) {
        const kept = { ...mergeUntouched(typed, base, fresh), ...Object.fromEntries(clashes.map((field) => [field, fresh[field]])) };
        setLoaded(saved);
        setName(kept.name); setModel(kept.model);
        setSpecifications(JSON.parse(kept.specifications));
        setSpecificationNotes(kept.notes);
        setConflict('This product');
        return;
      }
      // Only what was changed is sent: staff may correct specifications, but not send a name back.
      const changed = changedWords(typed, base);
      await update.mutateAsync({ id: productId, input: {
        ...(changed.includes('name') ? { name: typed.name } : {}),
        ...(changed.includes('model') ? { model: typed.model } : {}),
        ...(changed.includes('specifications') ? { specifications: cleanRows(specifications) } : {}),
        ...(changed.includes('notes') ? { specificationNotes: typed.notes || null } : {}),
      } });
      queryClient.invalidateQueries({ queryKey: pricingCardKeys.all });
      queryClient.invalidateQueries({ queryKey: pricingCardTemplateKeys.specCatalog });
      finish('Product data saved');
    } catch {
      // Shown above the form from the request's own error.
    } finally {
      setSaving(false);
    }
  };
  const submit = useSingleSubmit()(save);

  const config = previewTemplate ? previewTemplate.config : null;
  const shown = template ? applyOverridesTo(template, overrides) : null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Edit pricing card"
        description={loaded ? <span className="user-text" dir="auto">{loaded.name}</span> : undefined}
        actions={<>
          <Button variant="secondary" onClick={() => leave.ask(onClose)}>Cancel</Button>
          <Button icon={<Save />} isLoading={saving} disabled={!canSave} onClick={() => { void submit(); }}>Save</Button>
        </>}
      />
      <LeaveDialog leave={leave} />
      <ChangedMeanwhile what={conflict} />
      <SaveError error={update.error} failed="Could not save the product" lostTitle="It may have been saved" lostText="No answer from the server. Check the product before saving again; saving the same values twice changes nothing." />
      <ReadState reads={[product]} loading="Loading product data…" gone="This product no longer exists" />
      {tweakProblem && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{tweakProblem}</p>}
      <div className="flex flex-col gap-6 xl:grid xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          {product.data && (
            <Group title="Product data" testId="pricing-card-edit-product-data">
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Name">
                  <input type="text" value={name} onChange={(event) => setName(event.target.value)} disabled={!isAdmin} className={inputClass} maxLength={200} />
                  {nameProblem && <span role="alert" className="block text-xs font-semibold text-red-700">{nameProblem}</span>}
                </Field>
                <Field label="Model">
                  <input type="text" value={model} onChange={(event) => setModel(event.target.value)} disabled={!isAdmin} className={inputClass} maxLength={120} />
                  {modelProblem && <span role="alert" className="block text-xs font-semibold text-red-700">{modelProblem}</span>}
                </Field>
              </div>
              {!isAdmin && <p className="text-xs text-slate-500">Only an admin can change the name and model.</p>}
              <CanonicalSpecEditor
                englishOnly
                value={specifications}
                notes={specificationNotes}
                onChange={setSpecifications}
                onNotesChange={setSpecificationNotes}
              />
              {dimensionProblem && <p role="alert" className="text-sm font-semibold text-red-700">{dimensionProblem}</p>}
            </Group>
          )}

          {template && (
            <Group title="Feature icons">
              <FeatureHighlightPicker
                features={features}
                selectedCodes={iconCodes}
                max={template.featureMax}
                onToggle={(code) => setIcons(toggleFeatureSelection(iconCodes, code))}
                onReset={() => setIcons(null)}
              />
              <p className="text-xs text-slate-500">
                Pick up to {template.featureMax} icons for this print run. The badges you tick here show on the card in the order the template lays them out.
              </p>
            </Group>
          )}

          {template && config && (
            <>
              <Group title="Layout & palette">
                <div className="grid gap-3 md:grid-cols-2">
                  <Select label="Layout" value={config.appearance.layout} onChange={(value) => setConfigOverride('appearance.layout', value)}>
                    <option value="stack">Stack — classic block</option>
                    <option value="centered">Centered — retail-hero</option>
                  </Select>
                  <Select label="Palette" value={config.appearance.palette} onChange={(value) => setConfigOverride('appearance.palette', value)}>
                    <option value="color">Color</option>
                    <option value="thermal">Thermal — pure B&amp;W</option>
                  </Select>
                  <NumberField report={fields.report} label="Card width (mm)" step="1" min={20} max={210} value={Number(shown?.cardWidthMm ?? 0)} onChange={(value) => setOverride('cardWidthMm', value)} />
                  <NumberField report={fields.report} label="Card height (mm)" step="1" min={20} max={210} value={Number(shown?.cardHeightMm ?? 0)} onChange={(value) => setOverride('cardHeightMm', value)} />
                </div>
              </Group>

              <Group title="Header">
                <div className="grid gap-3 md:grid-cols-2">
                  <Toggle label="Show company logo" checked={config.header.companyLogo.show} onChange={(value) => setConfigOverride('header.companyLogo.show', value)} />
                  <NumberField report={fields.report} label="Company logo size (mm)" step="0.5" min={2} max={40} value={config.header.companyLogo.sizeMm} onChange={(value) => setConfigOverride('header.companyLogo.sizeMm', value)} />
                  <Select label="Brand display" value={config.header.brand.display} onChange={(value) => setConfigOverride('header.brand.display', value)}>
                    <option value="text">Text only</option>
                    <option value="logo">Logo only</option>
                    <option value="logo+text">Logo + text</option>
                  </Select>
                  <NumberField report={fields.report} label="Brand mark size (mm)" step="0.5" min={2} max={40} value={config.header.brand.sizeMm} onChange={(value) => setConfigOverride('header.brand.sizeMm', value)} />
                </div>
              </Group>

              <Group title="Body — title, model, dimensions, specs">
                <div className="grid gap-3 md:grid-cols-2">
                  <NumberField report={fields.report} label="Title font scale" step="0.05" min={0.5} max={3} value={config.body.title.fontScale} onChange={(value) => setConfigOverride('body.title.fontScale', value)} />
                  <Select label="Title max lines" value={String(config.body.title.maxLines)} onChange={(value) => setConfigOverride('body.title.maxLines', Number(value))}>
                    <option value="1">1</option>
                    <option value="2">2</option>
                    <option value="3">3</option>
                  </Select>
                  <NumberField report={fields.report} label="Details font scale (model, dimensions, specs)" step="0.05" min={0.5} max={3} value={config.body.detailsFontScale ?? 1} onChange={(value) => setConfigOverride('body.detailsFontScale', value)} />
                  <NumberField report={fields.report} label="Model font scale (multiplies details)" step="0.05" min={0.5} max={3} value={config.body.model.fontScale ?? 1} onChange={(value) => setConfigOverride('body.model.fontScale', value)} />
                  <Toggle label="Bold black details" checked={config.body.detailsBoldBlack ?? false} onChange={(value) => setConfigOverride('body.detailsBoldBlack', value)} />
                </div>
                <div className="grid gap-2 rounded-lg border border-slate-200 p-3 md:grid-cols-2">
                  <Toggle label="Show title" checked={config.body.title.show} onChange={(value) => setConfigOverride('body.title.show', value)} />
                  <Toggle label="Show model" checked={config.body.model.show} onChange={(value) => setConfigOverride('body.model.show', value)} />
                  <Toggle label="Show dimensions" checked={config.body.dimensions.show} onChange={(value) => setConfigOverride('body.dimensions.show', value)} />
                  <Toggle label="Show specs" checked={config.body.specs.show} onChange={(value) => setConfigOverride('body.specs.show', value)} />
                </div>
              </Group>

              <Group title="Price">
                <div className="grid gap-3 md:grid-cols-2">
                  <Select label="Prominence" value={config.price.prominence} onChange={(value) => setConfigOverride('price.prominence', value)}>
                    <option value="normal">Normal — 6 mm</option>
                    <option value="large">Large — 10 mm</option>
                    <option value="hero">Hero — 14 mm, own row</option>
                  </Select>
                  <Select label="Emphasis" value={config.price.emphasis} onChange={(value) => setConfigOverride('price.emphasis', value)}>
                    <option value="plain">Plain</option>
                    <option value="boxed">Boxed</option>
                    <option value="underlined">Underlined</option>
                  </Select>
                  <Select label="Weight" value={String(config.price.weight)} onChange={(value) => setConfigOverride('price.weight', Number(value))}>
                    <option value="500">500</option>
                    <option value="700">700</option>
                    <option value="800">800</option>
                    <option value="900">900</option>
                  </Select>
                  <NumberField report={fields.report} label="Price font scale" step="0.05" min={0.5} max={5} value={config.price.fontScale} onChange={(value) => setConfigOverride('price.fontScale', value)} />
                  <Toggle label="Show valid-until date" checked={config.price.validUntil.show} onChange={(value) => setConfigOverride('price.validUntil.show', value)} />
                </div>
              </Group>

              <Group title="Barcode & SKU">
                <div className="grid gap-3 md:grid-cols-2">
                  <Toggle label="Show barcode" checked={config.barcode.show} onChange={(value) => setConfigOverride('barcode.show', value)} />
                  <Toggle label="Show barcode digits" checked={config.barcode.showDigits} onChange={(value) => setConfigOverride('barcode.showDigits', value)} />
                  <NumberField report={fields.report} label="Barcode target width (mm)" step="1" min={10} max={210} value={config.barcode.targetWidthMm} onChange={(value) => setConfigOverride('barcode.targetWidthMm', value)} />
                  <Toggle label="Show SKU" checked={config.sku.show} onChange={(value) => setConfigOverride('sku.show', value)} />
                  <NumberField report={fields.report} label="SKU font scale" step="0.05" min={0.5} max={3} value={config.sku.fontScale ?? 1} onChange={(value) => setConfigOverride('sku.fontScale', value)} />
                </div>
              </Group>

              <Group title="Appearance — margins, border, gaps">
                <div className="grid gap-3 md:grid-cols-2">
                  <NumberField report={fields.report} label="Margin (mm)" step="0.5" min={0} max={30} value={config.appearance.marginMm} onChange={(value) => setConfigOverride('appearance.marginMm', value)} />
                  <NumberField report={fields.report} label="Inner gap (mm)" step="0.1" min={0} max={30} value={config.appearance.innerGapMm} onChange={(value) => setConfigOverride('appearance.innerGapMm', value)} />
                  <Select label="Border" value={String(config.appearance.borderPx)} onChange={(value) => setConfigOverride('appearance.borderPx', Number(value))}>
                    <option value="0">None</option>
                    <option value="1">1 px</option>
                    <option value="2">2 px</option>
                  </Select>
                  <NumberField report={fields.report} label="Global font scale" step="0.05" min={0.5} max={3} value={config.appearance.fontScale} onChange={(value) => setConfigOverride('appearance.fontScale', value)} />
                  <Toggle label="Section dividers" checked={config.appearance.sectionDividers} onChange={(value) => setConfigOverride('appearance.sectionDividers', value)} />
                  <Toggle label="Show features" checked={config.features.show} onChange={(value) => setConfigOverride('features.show', value)} />
                </div>
              </Group>

              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-500">
                  Saved locally on this browser for this product only. The shared template is not modified.
                </p>
                <button
                  type="button"
                  onClick={() => setOverrides({})}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800"
                >
                  Reset tweaks to template defaults
                </button>
              </div>
            </>
          )}
        </div>

        <aside className="order-first w-full max-w-sm min-w-0 space-y-3 self-center xl:sticky xl:top-0 xl:order-none xl:max-w-none xl:self-start" data-testid="pricing-card-edit-preview">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-600">Preview</h3>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            {previewTemplate && profile.data && card.data?.payload
              ? (() => {
                  const specRows = cleanRows(specifications);
                  const localSpecs = previewTemplate.specKeyOrder.length
                    ? resolveSpecsForTemplate(specRows, previewTemplate.specKeyOrder)
                    : card.data.payload.resolvedSpecs;
                  const localDims = parseDimensionsFromSpecs(specRows);
                  const previewProduct = {
                    ...card.data.payload,
                    name: name.trim() || card.data.payload.name,
                    model: model.trim() || card.data.payload.model,
                    resolvedSpecs: localSpecs,
                    dimensionsMm: Object.keys(localDims).length ? localDims : card.data.payload.dimensionsMm,
                  };
                  return (
                    <PricingCardPage
                      template={{ ...previewTemplate, paperMode: 'SINGLE_STICKER', paperSize: null }}
                      shopProfile={profile.data}
                      cards={[{ product: previewProduct, assets: { companyLogoUrl: profile.data.logoDataUrl ?? null, brandLogoUrl: brandLogoUrlOf(previewProduct) } }]}
                    />
                  );
                })()
              : <p className="text-sm text-slate-500">Loading preview…</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}

const inputClass = 'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500';

function Group({ title, testId, children }: { title: string; testId?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4" data-testid={testId}>
      <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-600">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="space-y-1 text-sm text-slate-700">
      <span className="block font-medium">{label}</span>
      {children}
    </label>
  );
}

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  return (
    <Field label={label}>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={inputClass}>{children}</select>
    </Field>
  );
}

function NumberField({ label, value, onChange, step = '1', min = 0, max = 210, report }: { label: string; value: number; onChange: (value: number) => void; step?: string; min?: number; max?: number; report: (name: string, bad: boolean) => void }) {
  return (
    <Field label={label}>
      <NumberInput name={label} step={step} min={min} max={max} value={value} onProblem={report} onValue={(next) => { if (next !== null) onChange(next); }} />
    </Field>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

function cleanRows(rows: ProductSpecification[]) {
  return rows
    .map((row) => ({ label: row.label.trim(), value: row.value.trim() }))
    .filter((row) => row.label !== '' || row.value !== '');
}

export function toggleFeatureSelection(selected: string[], code: string) {
  return selected.includes(code) ? selected.filter((item) => item !== code) : [...selected, code];
}

/** The product's own words on the card, each comparable as text. */
interface Words { name: string; model: string; specifications: string; notes: string }
const wordsOf = (product: { name: string; model: string; specifications?: ProductSpecification[] | null; specificationNotes?: string | null }): Words => ({
  name: product.name, model: product.model, specifications: JSON.stringify(cleanRows(product.specifications ?? [])), notes: (product.specificationNotes ?? '').trim(),
});
const changedWords = (typed: Words, base: Words) => (Object.keys(base) as Array<keyof Words>).filter((field) => typed[field] !== base[field]);

function writeAt(target: Record<string, unknown>, path: string, value: unknown) {
  const segments = path.split('.');
  let cursor = target;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const segment = segments[i];
    const existing = cursor[segment];
    const next = existing && typeof existing === 'object' && !Array.isArray(existing) ? { ...(existing as Record<string, unknown>) } : {};
    cursor[segment] = next;
    cursor = next;
  }
  cursor[segments[segments.length - 1]] = value;
}
