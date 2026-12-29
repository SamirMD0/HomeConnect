import { useEffect, useState, type ReactNode } from 'react';
import { Archive, Copy, Save } from 'lucide-react';
import toast from 'react-hot-toast';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { ConfirmPopup } from '../../components/ui/ConfirmPopup';
import { PageHeader } from '../../components/ui/PageHeader';
import { useLeaveWarning } from '../../components/ui/useLeaveWarning';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { PricingCardPage } from '../../features/pricing-card/components/PricingCardPage';
import { SpecKeySelector } from '../../features/pricing-card/components/SpecKeySelector';
import {
  AdminOnly, BackButton, ChangedMeanwhile, FieldProblem, inputClass, LeaveDialog, NumberInput,
  ReadState, SaveProblem, useFieldProblems,
} from '../../features/pricing-card/components/config-parts';
import {
  useArchivePricingCardTemplate,
  useCreatePricingCardTemplate,
  usePricingCardSpecCatalog,
  usePricingCardTemplate,
  useUpdatePricingCardTemplate,
} from '../../features/pricing-card/hooks/usePricingCardTemplates';
import { useShopProfile } from '../../features/pricing-card/hooks/useShopProfile';
import { pricingCardSamples } from '../../features/pricing-card/samples';
import { previewCard } from '../../features/pricing-card/samples/preview';
import { PricingCardTemplateConfigZ, type PricingCardTemplateConfig } from '../../features/pricing-card/schema/template-config.z';
import type {
  PricingCardTemplate,
  PricingCardTemplateInput,
} from '../../features/pricing-card/types/pricing-card.types';
import { useAuth } from '../../hooks/useAuth';

const defaultConfig: PricingCardTemplateConfig = {
  configVersion: 1,
  header: {
    companyLogo: { show: true, sizeMm: 10, position: 'left' },
    brand: { display: 'text', position: 'right', sizeMm: 8 },
  },
  body: {
    title: { show: true, maxLines: 2, fontScale: 1 },
    detailsFontScale: 1,
    detailsBoldBlack: false,
    model: { show: true, prefix: 'Model: ', fontScale: 1 },
    dimensions: { show: false },
    specs: { show: true, maxRows: 4 },
    image: { show: false, columnWidthPct: 0 },
  },
  features: { show: true, layout: 'row', showLabels: true, showValues: false },
  price: { show: true, fontScale: 1, weight: 800, emphasis: 'plain', prominence: 'large', validUntil: { show: true, format: 'd-mon-y' } },
  sku: { show: true, showSecretCode: true, prefix: 'SKU: ', fontScale: 1 },
  barcode: { show: true, showDigits: true, targetWidthMm: 40 },
  appearance: { marginMm: 2, innerGapMm: 1, borderPx: 1, sectionDividers: true, fontScale: 1, orientation: 'portrait', layout: 'stack', palette: 'color' },
};

const COLLAPSED_STATE_KEY = 'pricing-card-template-editor:collapsed-sections';

const LIST = '/pricing-cards/templates';

export function PricingCardTemplateEditorPage() {
  const { templateId = 'new' } = useParams();
  const { user } = useAuth();
  const isNew = templateId === 'new';
  const templateQuery = usePricingCardTemplate(isNew ? '' : templateId);

  if (user?.role !== 'ADMIN') return <AdminOnly what="Template editor" />;
  if (!isNew && !templateQuery.data) return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Edit template" actions={<BackButton to={LIST} />} />
      <ReadState reads={[templateQuery]} loading="Loading template…" gone="This template no longer exists." back={{ to: LIST, label: 'Back to templates' }} />
    </div>
  );
  // A different address is a different form: nothing typed carries over.
  return <TemplateEditor key={templateId} templateId={templateId} stored={isNew ? null : templateQuery.data!} refetch={templateQuery.refetch} />;
}

function TemplateEditor({ templateId, stored, refetch }: {
  templateId: string;
  stored: PricingCardTemplate | null;
  refetch: () => Promise<{ data?: PricingCardTemplate; isError: boolean; error: unknown }>;
}) {
  const navigate = useNavigate();
  const isNew = stored === null;
  const specCatalogQuery = usePricingCardSpecCatalog();
  const create = useCreatePricingCardTemplate();
  const update = useUpdatePricingCardTemplate();
  const archive = useArchivePricingCardTemplate();
  const profile = useShopProfile();
  const once = useSingleSubmit();
  const numbers = useFieldProblems();

  const source = stored ? fromTemplate(stored) : emptyForm();
  const sourceKey = JSON.stringify(source);
  const [editing, setEditing] = useState(() => ({ key: sourceKey, base: source, form: source }));
  if (editing.key !== sourceKey) setEditing({ key: sourceKey, base: source, form: mergeTyped(editing.form, editing.base, source) });
  const form = editing.form;
  const setForm: React.Dispatch<React.SetStateAction<TemplateFormState>> = (next) =>
    setEditing((current) => ({ ...current, form: typeof next === 'function' ? next(current.form) : next }));
  const [sampleIndex, setSampleIndex] = useState(0);
  const [changed, setChanged] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);
  const [takenName, setTakenName] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(editing.base);
  const leave = useLeaveWarning(dirty);

  const parsed = PricingCardTemplateConfigZ.safeParse(form.config);
  const parsedConfig = parsed.success ? parsed.data : null;
  const nameProblem = !form.name.trim() ? 'Enter a template name'
    : takenName === form.name.trim() ? 'Another template already has this name' : '';
  const invalid = numbers.any || !parsedConfig || !form.name.trim();

  const previewTemplate: PricingCardTemplate | null = parsedConfig ? {
    id: stored?.id ?? 'preview', name: form.name || 'Preview',
    description: form.description ?? null,
    paperMode: 'SINGLE_STICKER', paperSize: null,
    cardWidthMm: String(form.cardWidthMm), cardHeightMm: String(form.cardHeightMm),
    configVersion: 1, config: parsedConfig, featureMax: form.featureMax,
    specKeyOrder: form.specKeyOrder,
    defaultValidityDays: form.defaultValidityDays, isActive: true,
    archivedAt: null, archivedReason: null,
  } : null;

  const sample = pricingCardSamples[Math.min(sampleIndex, pricingCardSamples.length - 1)]!;
  const preview = previewTemplate && profile.data ? previewCard(sample, previewTemplate, profile.data) : null;

  const saveDraft = once(async (mode: 'update' | 'create') => {
    if (invalid) return;
    setChanged(null); setProblem(null); setTakenName(null);
    const input: PricingCardTemplateInput = {
      name: form.name.trim(),
      description: form.description?.trim() ? form.description.trim() : null,
      paperMode: form.paperMode,
      paperSize: form.paperMode === 'SHEET' ? (form.paperSize ?? 'A4') : null,
      cardWidthMm: form.cardWidthMm, cardHeightMm: form.cardHeightMm,
      config: parsedConfig!, featureMax: form.featureMax,
      specKeyOrder: form.specKeyOrder,
      defaultValidityDays: form.defaultValidityDays ?? null,
    };
    try {
      if (mode === 'update' && !isNew) {
        const answer = await refetch();
        if (answer.isError || !answer.data) throw answer.error;
        const fresh = fromTemplate(answer.data);
        if (JSON.stringify(fresh) !== JSON.stringify(editing.base)) {
          setEditing({ key: JSON.stringify(fresh), base: fresh, form: mergeTyped(form, editing.base, fresh) });
          setChanged('This template');
          return;
        }
      }
      const saved = mode === 'update' && !isNew
        ? await update.mutateAsync({ id: templateId, input })
        : await create.mutateAsync(input);
      toast.success(mode === 'create' ? 'Template created' : 'Template saved');
      setEditing((current) => ({ ...current, base: current.form }));
      if (mode === 'create') navigate(`${LIST}/${saved.id}`);
    } catch (error) {
      const code = (error as { response?: { data?: { error?: { code?: string } } } } | null)?.response?.data?.error?.code;
      if (code === 'PRICING_CARD_TEMPLATE_CONFLICT') setTakenName(input.name);
      else setProblem(error);
    }
  });

  const doArchive = once(async () => {
    setArchiving(false);
    if (isNew) return;
    setProblem(null);
    try {
      await archive.mutateAsync({ id: templateId });
      toast.success('Template archived');
      navigate(LIST);
    } catch (error) {
      setProblem(error);
    }
  });

  const pending = create.isPending || update.isPending || archive.isPending;
  const number = (label: string, value: number | null, onValue: (value: number) => void, range: { min: number; max: number; integer?: boolean }, step?: string) => (
    <NumberInput name={label} value={value} step={step} {...range} onValue={(next) => onValue(next!)} onProblem={numbers.report} />
  );

  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <PageHeader title={isNew ? 'New pricing card template' : `Edit template: ${stored.name}`} description="The preview shows the card at its real size and layout, with a sample product."
        actions={<BackButton to={LIST} leave={leave} />} />
      <LeaveDialog leave={leave} />
      {archiving && <ConfirmPopup title="Archive this template?" message={archiveWarning(templateId, stored?.name ?? '', profile.data)} onCancel={() => setArchiving(false)} onConfirm={() => void doArchive()} />}
      {stored && !stored.isActive && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">This template is archived. Saving brings it back.</p>}
      <ReadState reads={[profile, specCatalogQuery]} loading="Loading…" />

      <div className="flex flex-col gap-4 xl:grid xl:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)] xl:items-start">
        <form className="min-w-0 space-y-3" noValidate onSubmit={(event) => { event.preventDefault(); void saveDraft(isNew ? 'create' : 'update'); }}>
          <Group id="layout" title="Layout" hint="Paper mode, sheet size, physical mm.">
            <Field label="Name"><input type="text" dir="auto" maxLength={120} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} className={inputClass} aria-invalid={(dirty || takenName !== null) && Boolean(nameProblem)} /><FieldProblem message={dirty || takenName !== null ? nameProblem : ''} /></Field>
            <Field label="Description"><input type="text" maxLength={500} value={form.description ?? ''} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} className={inputClass} /></Field>
            <Field label="Mode">
              <select value={form.paperMode} onChange={(event) => setForm((current) => ({ ...current, paperMode: event.target.value as PricingCardTemplateInput['paperMode'] }))} className={inputClass}>
                <option value="SINGLE_STICKER">Single sticker</option>
                <option value="SHEET">Sheet</option>
              </select>
            </Field>
            {form.paperMode === 'SHEET' && (
              <Field label="Sheet size">
                <select value={form.paperSize ?? 'A4'} onChange={(event) => setForm((current) => ({ ...current, paperSize: event.target.value as 'A4' | 'LETTER' }))} className={inputClass}>
                  <option value="A4">A4</option>
                  <option value="LETTER">Letter</option>
                </select>
              </Field>
            )}
            <Field label="Card width (mm)">{number('Card width (mm)', form.cardWidthMm, (cardWidthMm) => setForm((current) => ({ ...current, cardWidthMm })), { min: 20, max: 210 })}</Field>
            <Field label="Card height (mm)">{number('Card height (mm)', form.cardHeightMm, (cardHeightMm) => setForm((current) => ({ ...current, cardHeightMm })), { min: 20, max: 210 })}</Field>
          </Group>

          <Group id="header" title="Header" hint="Company logo and brand mark.">
            <Toggle label="Company logo" checked={form.config.header.companyLogo.show} onChange={(show) => setConfigPart(setForm, 'header', (h) => ({ ...h, companyLogo: { ...h.companyLogo, show } }))} />
            <Field label="Logo size (mm)">{number('Logo size (mm)', form.config.header.companyLogo.sizeMm, (sizeMm) => setConfigPart(setForm, 'header', (h) => ({ ...h, companyLogo: { ...h.companyLogo, sizeMm } })), { min: 1, max: 100 })}</Field>
            <Field label="Logo position">
              <select value={form.config.header.companyLogo.position} onChange={(event) => setConfigPart(setForm, 'header', (h) => ({ ...h, companyLogo: { ...h.companyLogo, position: event.target.value as 'left' | 'right' } }))} className={inputClass}>
                <option value="left">Left</option><option value="right">Right</option>
              </select>
            </Field>
            <Field label="Brand display">
              <select value={form.config.header.brand.display} onChange={(event) => setConfigPart(setForm, 'header', (h) => ({ ...h, brand: { ...h.brand, display: event.target.value as 'text' | 'logo' | 'logo+text' } }))} className={inputClass}>
                <option value="text">Text only</option><option value="logo">Logo only</option><option value="logo+text">Logo and text</option>
              </select>
            </Field>
            <Field label="Brand position">
              <select value={form.config.header.brand.position} onChange={(event) => setConfigPart(setForm, 'header', (h) => ({ ...h, brand: { ...h.brand, position: event.target.value as 'left' | 'right' } }))} className={inputClass}>
                <option value="left">Left</option><option value="right">Right</option>
              </select>
            </Field>
          </Group>

          <Group id="product" title="Product info" hint="Title, model, dimensions, and spec rows.">
            <Toggle label="Title" checked={form.config.body.title.show} onChange={(show) => setConfigPart(setForm, 'body', (b) => ({ ...b, title: { ...b.title, show } }))} />
            <Field label="Title max lines">
              <select value={form.config.body.title.maxLines} onChange={(event) => setConfigPart(setForm, 'body', (b) => ({ ...b, title: { ...b.title, maxLines: Number(event.target.value) as 1 | 2 | 3 } }))} className={inputClass}>
                <option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
              </select>
            </Field>
            <Field label="Title font size">
              {number('Title font size', form.config.body.title.fontScale, (fontScale) => setConfigPart(setForm, 'body', (b) => ({ ...b, title: { ...b.title, fontScale } })), { min: 0.1, max: 10 }, '0.1')}
              <span className="block text-xs text-slate-500">1 is standard; use 0.8 for smaller or 1.2 for larger.</span>
            </Field>
            <Field label="Details & specs font size">
              {number('Details & specs font size', form.config.body.detailsFontScale ?? 1, (detailsFontScale) => setConfigPart(setForm, 'body', (b) => ({ ...b, detailsFontScale })), { min: 0.1, max: 10 }, '0.1')}
              <span className="block text-xs text-slate-500">Controls model, dimensions, and specification rows together.</span>
            </Field>
            <Field label="Details text style">
              <select value={(form.config.body.detailsBoldBlack ?? false) ? 'bold-black' : 'muted'} onChange={(event) => setConfigPart(setForm, 'body', (b) => ({ ...b, detailsBoldBlack: event.target.value === 'bold-black' }))} className={inputClass}>
                <option value="muted">Muted gray</option>
                <option value="bold-black">Bold black</option>
              </select>
              <span className="block text-xs text-slate-500">Applies to model, dimensions, and specification rows.</span>
            </Field>
            <Toggle label="Model" checked={form.config.body.model.show} onChange={(show) => setConfigPart(setForm, 'body', (b) => ({ ...b, model: { ...b.model, show } }))} />
            <Field label="Model prefix"><input type="text" maxLength={40} value={form.config.body.model.prefix ?? ''} onChange={(event) => setConfigPart(setForm, 'body', (b) => ({ ...b, model: { ...b.model, prefix: event.target.value } }))} className={inputClass} /></Field>
            <Toggle label="Dimensions" checked={form.config.body.dimensions.show} onChange={(show) => setConfigPart(setForm, 'body', (b) => ({ ...b, dimensions: { show } }))} />
            <Toggle label="Specs" checked={form.config.body.specs.show} onChange={(show) => setConfigPart(setForm, 'body', (b) => ({ ...b, specs: { ...b.specs, show } }))} />
            <Field label="Spec max rows">{number('Spec max rows', form.config.body.specs.maxRows, (maxRows) => setConfigPart(setForm, 'body', (b) => ({ ...b, specs: { ...b.specs, maxRows } })), { min: 0, max: 40, integer: true })}</Field>
            <div className="md:col-span-2 space-y-2">
              <label className="block text-sm font-medium text-slate-700">Spec keys shown</label>
              {specCatalogQuery.isLoading && <p className="text-sm text-slate-500">Loading specification catalog…</p>}
              <SpecKeySelector
                catalog={specCatalogQuery.data ?? []}
                value={form.specKeyOrder}
                onChange={(specKeyOrder) => setForm((current) => ({ ...current, specKeyOrder }))}
                disabled={pending}
              />
              <p className="text-xs text-slate-500">Resolved from the product's specifications in this order.</p>
            </div>
          </Group>

          <Group id="features" title="Features" hint="Highlighted icons on the card.">
            <Toggle label="Show features block" checked={form.config.features.show} onChange={(show) => setConfigPart(setForm, 'features', (f) => ({ ...f, show }))} />
            <Field label="Layout">
              <select value={form.config.features.layout} onChange={(event) => setConfigPart(setForm, 'features', (f) => ({ ...f, layout: event.target.value as 'row' | 'grid-chip' }))} className={inputClass}>
                <option value="row">Row</option><option value="grid-chip">Grid chips</option>
              </select>
            </Field>
            <Toggle label="Show labels" checked={form.config.features.showLabels} onChange={(showLabels) => setConfigPart(setForm, 'features', (f) => ({ ...f, showLabels }))} />
            <Toggle label="Show values" checked={form.config.features.showValues} onChange={(showValues) => setConfigPart(setForm, 'features', (f) => ({ ...f, showValues }))} />
            <Field label="Feature max">{number('Feature max', form.featureMax, (featureMax) => setForm((current) => ({ ...current, featureMax })), { min: 0, max: 8, integer: true })}</Field>
          </Group>

          <Group id="price" title="Price" hint="Prominence, weight, and emphasis.">
            <Toggle label="Show price" checked={form.config.price.show} onChange={(show) => setConfigPart(setForm, 'price', (p) => ({ ...p, show }))} />
            <Field label="Prominence">
              <select value={form.config.price.prominence} onChange={(event) => setConfigPart(setForm, 'price', (p) => ({ ...p, prominence: event.target.value as 'normal' | 'large' | 'hero' }))} className={inputClass}>
                <option value="normal">Normal — 6 mm</option><option value="large">Large — 10 mm</option><option value="hero">Hero — 14 mm, own row</option>
              </select>
            </Field>
            <Field label="Price font scale">{number('Price font scale', form.config.price.fontScale, (fontScale) => setConfigPart(setForm, 'price', (p) => ({ ...p, fontScale })), { min: 0.1, max: 10 }, '0.1')}</Field>
            <Field label="Weight">
              <select value={form.config.price.weight} onChange={(event) => setConfigPart(setForm, 'price', (p) => ({ ...p, weight: Number(event.target.value) as 500 | 700 | 800 | 900 }))} className={inputClass}>
                <option value={500}>500</option><option value={700}>700</option><option value={800}>800</option><option value={900}>900</option>
              </select>
            </Field>
            <Field label="Emphasis">
              <select value={form.config.price.emphasis} onChange={(event) => setConfigPart(setForm, 'price', (p) => ({ ...p, emphasis: event.target.value as 'plain' | 'boxed' | 'underlined' }))} className={inputClass}>
                <option value="plain">Plain</option><option value="boxed">Boxed</option><option value="underlined">Underlined</option>
              </select>
            </Field>
          </Group>

          <Group id="barcode-sku" title="Barcode & SKU" hint="Barcode size and SKU display.">
            <Toggle label="Show barcode" checked={form.config.barcode.show} onChange={(show) => setConfigPart(setForm, 'barcode', (b) => ({ ...b, show }))} />
            <Toggle label="Show digits" checked={form.config.barcode.showDigits} onChange={(showDigits) => setConfigPart(setForm, 'barcode', (b) => ({ ...b, showDigits }))} />
            <Field label="Target width (mm)">{number('Target width (mm)', form.config.barcode.targetWidthMm, (targetWidthMm) => setConfigPart(setForm, 'barcode', (b) => ({ ...b, targetWidthMm })), { min: 10, max: 210 })}</Field>
            <Toggle label="Show SKU" checked={form.config.sku.show} onChange={(show) => setConfigPart(setForm, 'sku', (s) => ({ ...s, show }))} />
            <Toggle label="Include secret code" checked={form.config.sku.showSecretCode} onChange={(showSecretCode) => setConfigPart(setForm, 'sku', (s) => ({ ...s, showSecretCode }))} />
            <Field label="SKU prefix"><input type="text" maxLength={40} value={form.config.sku.prefix} onChange={(event) => setConfigPart(setForm, 'sku', (s) => ({ ...s, prefix: event.target.value }))} className={inputClass} /></Field>
          </Group>

          <Group id="validity" title="Validity" hint="Valid-until block and default expiry.">
            <Toggle label="Show valid-until on card" checked={form.config.price.validUntil.show} onChange={(show) => setConfigPart(setForm, 'price', (p) => ({ ...p, validUntil: { ...p.validUntil, show } }))} />
            <Field label="Format">
              <select value={form.config.price.validUntil.format} onChange={(event) => setConfigPart(setForm, 'price', (p) => ({ ...p, validUntil: { ...p.validUntil, format: event.target.value as 'dmy' | 'd-mon-y' | 'iso' } }))} className={inputClass}>
                <option value="dmy">30/09/2026</option><option value="d-mon-y">30 Sep 2026</option><option value="iso">2026-09-30</option>
              </select>
            </Field>
            <Field label="Default validity days (overrides shop default)"><NumberInput name="Default validity days" optional min={0} max={3650} integer value={form.defaultValidityDays} onValue={(defaultValidityDays) => setForm((current) => ({ ...current, defaultValidityDays }))} onProblem={numbers.report} /></Field>
          </Group>

          <Group id="appearance" title="Appearance" hint="Layout, margins, border, dividers, and orientation.">
            <Field label="Layout">
              <select value={form.config.appearance.layout} onChange={(event) => setConfigPart(setForm, 'appearance', (a) => ({ ...a, layout: event.target.value as 'stack' | 'centered' }))} className={inputClass}>
                <option value="stack">Stack — classic block layout</option>
                <option value="centered">Centered — retail-hero layout</option>
              </select>
            </Field>
            <Field label="Palette">
              <select value={form.config.appearance.palette} onChange={(event) => setConfigPart(setForm, 'appearance', (a) => ({ ...a, palette: event.target.value as 'color' | 'thermal' }))} className={inputClass}>
                <option value="color">Color — standard palette</option>
                <option value="thermal">Thermal — pure black on white (XP-80T)</option>
              </select>
            </Field>
            <Field label="Margin (mm)">{number('Margin (mm)', form.config.appearance.marginMm, (marginMm) => setConfigPart(setForm, 'appearance', (a) => ({ ...a, marginMm })), { min: 0, max: 30 })}</Field>
            <Field label="Inner gap (mm)">{number('Inner gap (mm)', form.config.appearance.innerGapMm, (innerGapMm) => setConfigPart(setForm, 'appearance', (a) => ({ ...a, innerGapMm })), { min: 0, max: 30 })}</Field>
            <Field label="Border (px)">
              <select value={form.config.appearance.borderPx} onChange={(event) => setConfigPart(setForm, 'appearance', (a) => ({ ...a, borderPx: Number(event.target.value) as 0 | 1 | 2 }))} className={inputClass}>
                <option value={0}>0</option><option value={1}>1</option><option value={2}>2</option>
              </select>
            </Field>
            <Toggle label="Section dividers" checked={form.config.appearance.sectionDividers} onChange={(sectionDividers) => setConfigPart(setForm, 'appearance', (a) => ({ ...a, sectionDividers }))} />
            <Field label="Global font scale">{number('Global font scale', form.config.appearance.fontScale, (fontScale) => setConfigPart(setForm, 'appearance', (a) => ({ ...a, fontScale })), { min: 0.1, max: 10 }, '0.1')}</Field>
            <Field label="Orientation">
              <select value={form.config.appearance.orientation} onChange={(event) => setConfigPart(setForm, 'appearance', (a) => ({ ...a, orientation: event.target.value as 'portrait' | 'landscape' }))} className={inputClass}>
                <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
              </select>
            </Field>
          </Group>

          <Group id="advanced" title="Advanced" hint="Product image column — most templates leave this off." startCollapsed>
            <Toggle label="Image column" checked={form.config.body.image.show} onChange={(show) => setConfigPart(setForm, 'body', (b) => ({ ...b, image: { ...b.image, show } }))} />
            <Field label="Image width (%)">{number('Image width (%)', form.config.body.image.columnWidthPct, (columnWidthPct) => setConfigPart(setForm, 'body', (b) => ({ ...b, image: { ...b.image, columnWidthPct } })), { min: 0, max: 80 })}</Field>
          </Group>

          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            {(numbers.any || !parsedConfig) && <p role="alert" className="text-sm font-semibold text-red-700">Some values are not allowed. Check the marked fields.</p>}
            <ChangedMeanwhile what={changed} />
            <SaveProblem error={problem} />
            <div className="flex flex-wrap gap-3">
              {!isNew && <Button type="submit" icon={<Save />} disabled={pending || invalid || (!dirty && stored.isActive)}>Save</Button>}
              <Button variant={isNew ? 'primary' : 'secondary'} icon={<Copy />} onClick={() => void saveDraft('create')} disabled={pending || invalid}>{isNew ? 'Create template' : 'Save as new'}</Button>
              {stored?.isActive && <Button variant="secondary" icon={<Archive />} onClick={() => setArchiving(true)} disabled={pending} className="ml-auto">Archive template</Button>}
            </div>
          </section>
        </form>

        <aside data-testid="template-editor-preview" className="order-first w-full max-w-sm min-w-0 space-y-3 self-center xl:sticky xl:top-24 xl:order-none xl:max-w-none xl:self-start">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <label className="space-y-1 text-sm text-slate-700"><span className="block font-medium">Preview product</span>
              <select value={sampleIndex} onChange={(event) => setSampleIndex(Number(event.target.value))} className={inputClass}>
                {pricingCardSamples.map((entry, index) => <option key={entry.name} value={index}>{entry.name}</option>)}
              </select>
            </label>
          </div>
          <div className="overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-4">
            {previewTemplate && preview && profile.data
              ? <PricingCardPage cards={[preview]} template={previewTemplate} shopProfile={profile.data} />
              : <p className="text-sm text-slate-500">{previewTemplate ? 'Loading preview…' : 'Fix the marked fields to see the preview.'}</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}

/** Says what still points at a template before it is archived. */
export function archiveWarning(id: string, name: string, profile?: { defaultPricingCardTemplateId: string | null; categoryDefaultTemplates?: Record<string, string | null> } | null) {
  const types = Object.values(profile?.categoryDefaultTemplates ?? {}).filter((value) => value === id).length;
  return [
    `"${name}" can no longer be chosen for printing.`,
    profile?.defaultPricingCardTemplateId === id ? 'It is the shop default template.' : '',
    types ? `It is assigned to ${types} product type${types === 1 ? '' : 's'}.` : '',
    'Cards already printed keep their records.',
  ].filter(Boolean).join('\n');
}

/** Keeps what was changed here, section by section, and takes the newer value everywhere else. */
export function mergeTyped<T>(mine: T, base: T, next: T): T {
  if (JSON.stringify(mine) === JSON.stringify(base)) return next;
  const plain = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  if (!plain(mine) || !plain(base) || !plain(next)) return mine;
  return Object.fromEntries(Object.keys({ ...next, ...mine }).map((key) => [key, mergeTyped(mine[key], base[key], next[key])])) as T;
}

interface TemplateFormState {
  name: string;
  description: string | null;
  paperMode: PricingCardTemplateInput['paperMode'];
  paperSize: PricingCardTemplateInput['paperSize'];
  cardWidthMm: number;
  cardHeightMm: number;
  config: PricingCardTemplateConfig;
  featureMax: number;
  specKeyOrder: string[];
  defaultValidityDays: number | null;
}

function emptyForm(): TemplateFormState {
  return {
    name: '', description: '',
    paperMode: 'SINGLE_STICKER', paperSize: null,
    cardWidthMm: 72, cardHeightMm: 50,
    config: structuredClone(defaultConfig), featureMax: 4,
    specKeyOrder: [], defaultValidityDays: null,
  };
}

export function fromTemplate(template: PricingCardTemplate): TemplateFormState {
  return {
    name: template.name, description: template.description,
    paperMode: template.paperMode, paperSize: template.paperSize ?? null,
    cardWidthMm: Number(template.cardWidthMm), cardHeightMm: Number(template.cardHeightMm),
    config: structuredClone(template.config), featureMax: template.featureMax,
    specKeyOrder: [...template.specKeyOrder], defaultValidityDays: template.defaultValidityDays ?? null,
  };
}

function setConfigPart<K extends keyof PricingCardTemplateConfig>(
  setForm: React.Dispatch<React.SetStateAction<TemplateFormState>>,
  key: K,
  producer: (current: PricingCardTemplateConfig[K]) => PricingCardTemplateConfig[K],
) {
  setForm((current) => ({ ...current, config: { ...current.config, [key]: producer(current.config[key]) } }));
}

interface GroupProps {
  id: string;
  title: string;
  hint?: string;
  startCollapsed?: boolean;
  children: ReactNode;
}

/**
 * Native `<details>` so keyboard, screen-reader, and no-JS environments all get
 * the same expand/collapse. Persists collapsed state per group to sessionStorage
 * so the editor remembers what the admin folded away as they iterate.
 */
export function Group({ id, title, hint, startCollapsed = false, children }: GroupProps) {
  const [open, setOpen] = useState(() => readGroupOpen(id, !startCollapsed));
  useEffect(() => { writeGroupOpen(id, open); }, [id, open]);
  return (
    <details
      open={open}
      data-group-id={id}
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
      className="group rounded-xl border border-slate-200 bg-white p-4 open:pb-4"
    >
      <summary className="flex cursor-pointer select-none items-center justify-between gap-3 rounded-md text-sm font-semibold uppercase tracking-wide text-slate-600 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2">
          <span aria-hidden className="text-slate-400 group-open:rotate-90 transition-transform">▶</span>
          {title}
        </span>
        {hint && <span className="hidden text-xs font-normal normal-case tracking-normal text-slate-400 sm:inline">{hint}</span>}
      </summary>
      <div className="mt-3 grid gap-3 md:grid-cols-2">{children}</div>
    </details>
  );
}

function Field({ label, children, fullWidth = false }: { label: string; children: React.ReactNode; fullWidth?: boolean }) {
  return (
    <label className={`space-y-1 text-sm text-slate-700 ${fullWidth ? 'md:col-span-2' : ''}`}>
      <span className="block font-medium">{label}</span>
      {children}
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700 md:col-span-1">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

function readGroupOpen(id: string, fallback: boolean): boolean {
  if (typeof sessionStorage === 'undefined') return fallback;
  try {
    const raw = sessionStorage.getItem(COLLAPSED_STATE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, boolean>;
    return typeof parsed[id] === 'boolean' ? parsed[id] : fallback;
  } catch {
    return fallback;
  }
}

function writeGroupOpen(id: string, open: boolean) {
  if (typeof sessionStorage === 'undefined') return;
  try {
    const raw = sessionStorage.getItem(COLLAPSED_STATE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    parsed[id] = open;
    sessionStorage.setItem(COLLAPSED_STATE_KEY, JSON.stringify(parsed));
  } catch {
    // sessionStorage may be blocked (private windows) — silently ignore.
  }
}
