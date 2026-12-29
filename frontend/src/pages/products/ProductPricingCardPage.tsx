import { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import toast from 'react-hot-toast';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/PageHeader';
import { BrowserPrintHint } from '../../features/products/components/BrowserPrintHint';
import { LabelSecretPrintControls } from '../../features/products/components/LabelSecretPrintControls';
import { ProductLabelWarnings } from '../../features/products/components/ProductLabelWarnings';
import { useLabelFit } from '../../features/products/hooks/useLabelFit';
import { CardTooSmall } from '../../features/pricing-card/components/CardTooSmall';
import { useProduct } from '../../features/products/hooks/useProducts';
import { canPrintLabelsDirectly } from '../../features/products/utils/print-labels';
import { parseManualDiscountStages } from '../../features/products/utils/discount-stages';
import { BackButton, ReadState } from '../../features/pricing-card/components/config-parts';
import { PricingCardEditor } from '../../features/pricing-card/components/PricingCardEditor';
import { ThermalPrintWarning } from '../../features/pricing-card/components/ThermalPrintWarning';
import { brandLogoUrlOf } from '../../features/pricing-card/components/PricingCard';
import { PricingCardControls, validCopies } from '../../features/pricing-card/components/PricingCardControls';
import { applyOverridesTo, readOverrides, type PricingCardOverrides } from '../../features/pricing-card/overrides/pricing-card-overrides';
import { PricingCardPage } from '../../features/pricing-card/components/PricingCardPage';
import { usePricingCard, usePricingCardSecretPreview, useRecordPricingCardPrint } from '../../features/pricing-card/hooks/usePricingCard';
import { usePricingCardIndex } from '../../features/pricing-card/hooks/usePricingCardIndex';
import { usePricingCardTemplates } from '../../features/pricing-card/hooks/usePricingCardTemplates';
import { useShopProfile } from '../../features/pricing-card/hooks/useShopProfile';
import type { PricingCardData, RecordPricingCardPrintInput } from '../../features/pricing-card/types/pricing-card.types';
import { printPricingCards } from '../../features/pricing-card/utils/print-pricing-cards';
import { useLabelSecretConfiguration } from '../../features/pricing/hooks/usePricingPresets';
import { useAuth } from '../../hooks/useAuth';

export function ProductPricingCardPage() {
  const { id = '' } = useParams();
  const { user } = useAuth();
  // Card tweaks belong to the person who made them, not to the next one on this computer.
  const overrideKey = `${user?.id}:${id}`;
  return <CardPage key={overrideKey} id={id} overrideKey={overrideKey} />;
}

function CardPage({ id, overrideKey }: { id: string; overrideKey: string }) {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const profile = useShopProfile();
  const templates = usePricingCardTemplates(true);
  const activeTemplates = templates.data ?? [];
  const resolution = usePricingCardIndex(id ? [id] : []);
  const product = useProduct(id);
  const asked = params.get('template');
  const resolvedDefaultId = resolution.data?.find((entry) => entry.productId === id)?.resolvedTemplateId;
  // Until the product's own template is known, nothing is chosen: a different one must not print in its place.
  const selectedTemplateId = asked ?? (resolution.isLoading || (resolution.isError && !resolution.data) ? '' : activeDefaultTemplateId(activeTemplates, resolvedDefaultId ?? profile.data?.defaultPricingCardTemplateId));
  const selectedTemplate = activeTemplates.find(({ id: templateId }) => templateId === selectedTemplateId);
  const templateGone = Boolean(asked && templates.data && !selectedTemplate);
  const [copiesText, setCopiesText] = useState(params.get('copies') ?? '1');
  const copies = validCopies(copiesText) ? Number(copiesText) : 1;
  const validUntil = resolvePricingCardValidUntil(params.get('until'), selectedTemplate?.defaultValidityDays, profile.data?.defaultCardValidityDays);
  const featureParam = params.get('features');
  const selectedFeatures = useMemo(() => featureParam === null ? null : featureParam.split(',').filter(Boolean), [featureParam]);
  const card = usePricingCard(id, { templateId: selectedTemplate ? selectedTemplateId : '', validUntil, includePriceCode: true, featureCodes: selectedFeatures ?? undefined });
  // Every icon this product offers, also when the address names only some of them; the same read when it names none.
  const allIcons = usePricingCard(id, { templateId: selectedTemplate ? selectedTemplateId : '', validUntil, includePriceCode: true, featureCodes: undefined });
  const secret = usePricingCardSecretPreview();
  const recordPrint = useRecordPricingCardPrint();
  const secretConfig = useLabelSecretConfiguration();
  const [pricingPresetId, setPricingPresetId] = useState('');
  const [encodingPresetId, setEncodingPresetId] = useState('');
  const [manualStages, setManualStages] = useState('');
  const [manualStagesEnabled, setManualStagesEnabled] = useState(false);
  const [overrides, setOverrides] = useState<PricingCardOverrides>(() => (id ? readOverrides(overrideKey) : {}));
  const effectiveTemplate = useMemo(() => (selectedTemplate ? applyOverridesTo(selectedTemplate, overrides) : undefined), [selectedTemplate, overrides]);
  const [printing, setPrinting] = useState(false);
  const printingNow = useRef(false);

  useEffect(() => {
    if (!secretConfig.data) return;
    setPricingPresetId(secretConfig.data.settings?.defaultPricingPresetId ?? '');
    setEncodingPresetId(secretConfig.data.settings?.defaultEncodingPresetId ?? '');
  }, [secretConfig.data]);
  const resetSecret = secret.reset;
  useEffect(() => { resetSecret(); }, [encodingPresetId, manualStages, manualStagesEnabled, pricingPresetId, resetSecret, selectedFeatures, selectedTemplateId, validUntil]);

  const change = (patch: Record<string, string | null>) => setParams((current) => {
    const next = new URLSearchParams(current);
    for (const [name, value] of Object.entries(patch)) if (value === null) next.delete(name); else next.set(name, value);
    return next;
  }, { replace: true, state });

  const result = secret.data ?? card.data;
  // The staff code keeps its answer, but the product's own words are the latest saved ones.
  const payload = useMemo(() => {
    if (!secret.data || !card.data) return result?.payload;
    const { name, model, resolvedSpecs, dimensionsMm } = card.data.payload;
    return { ...secret.data.payload, name, model, resolvedSpecs, dimensionsMm };
  }, [card.data, result, secret.data]);
  const features = allIcons.data?.payload.features ?? [];
  const cards = useMemo(() => payload ? Array.from({ length: copies }, () => ({ product: payload, assets: { companyLogoUrl: profile.data?.logoDataUrl ?? null, brandLogoUrl: brandLogoUrlOf(payload) } })) : [], [copies, payload, profile.data?.logoDataUrl]);
  const fitted = useMemo(() => payload ? [payload] : [], [payload]);
  const fit = useLabelFit(fitted);
  // A card being read again (after a save, say) still shows the old words: it must not print yet.
  const ready = Boolean(fit.ready && !card.isFetching && selectedTemplate && profile.data && payload && validUntil && !card.isLoading && validCopies(copiesText));

  const editing = params.get('edit') === '1';
  // Icons chosen on the edit page, put in this page's own address once it is back in front.
  const [savedIcons, setSavedIcons] = useState<{ codes: string[] | null } | null>(null);
  useEffect(() => {
    if (editing || !savedIcons) return;
    change({ features: savedIcons.codes?.join(',') ?? null });
    setSavedIcons(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, savedIcons]);

  if (editing) {
    // Opened from this page: go back to it, so the next Back leaves the card. Opened by its address: just close.
    const close = () => { if ((state as { fromCard?: boolean } | null)?.fromCard) navigate(-1); else change({ edit: null }); };
    return <PricingCardEditor
      productId={id}
      overrideKey={overrideKey}
      template={selectedTemplate}
      validUntil={validUntil}
      features={features}
      selectedFeatures={selectedFeatures}
      onFeaturesSaved={(codes) => setSavedIcons({ codes })}
      onOverridesSaved={setOverrides}
      onClose={close}
    />;
  }

  const applySecret = () => secret.mutate({ productId: id, input: {
    templateId: selectedTemplateId, validUntil, featureCodes: selectedFeatures ?? undefined,
    includePriceCode: true, includePrice: true, hiddenPricingPresetId: pricingPresetId, encodingPresetId,
    ...(manualStagesEnabled ? { manualDiscountStages: parseManualDiscountStages(manualStages) ?? undefined } : {}),
  } }, {
    onSuccess: () => { toast.success('Staff price code updated for this print run'); },
    onError: () => toast.error('Unable to apply the staff price selection. The preview is unchanged.'),
  });
  const print = () => {
    if (!effectiveTemplate || !payload || !profile.data || printingNow.current) return;
    if (Number(effectiveTemplate.cardWidthMm) > 100 && !canPrintLabelsDirectly()) {
      toast('Cards larger than 100 mm print best from the desktop app — the browser may scale the page.');
    }
    const size = effectiveTemplate.paperMode === 'SINGLE_STICKER'
      ? { widthMm: Number(effectiveTemplate.cardWidthMm), heightMm: Number(effectiveTemplate.cardHeightMm) }
      : null;
    printingNow.current = true;
    setPrinting(true);
    void printPricingCardAndSnapshot({
      print: () => printPricingCards(size),
      snapshot: profile.data.snapshotPrintedCards && user?.role === 'ADMIN'
        ? () => recordPrint.mutateAsync(snapshotInput(payload, effectiveTemplate.id, copies, pricingPresetId, encodingPresetId))
        : undefined,
      onSnapshotError: () => toast.error('The card printed, but its print record could not be saved.'),
    }).then((printed) => { if (printed.error) toast.error(`Printing failed: ${printed.error}`); })
      .finally(() => { printingNow.current = false; setPrinting(false); });
  };

  return <div className="product-label-page space-y-4">
    <div className="no-print">
      <PageHeader
        title="Print pricing card"
        description={payload ? <span className="user-text" dir="auto">{payload.name}</span> : undefined}
        actions={<>
          <BackButton to="/products" />
          <Button variant="secondary" icon={<Pencil />} disabled={!selectedTemplate} data-testid="pricing-card-edit-button"
            onClick={() => navigate({ search: withParam(params, 'edit', '1') }, { state: { ...(state as object | null), fromCard: true } })}>Edit</Button>
        </>}
      />
    </div>
    <div className="no-print"><ReadState reads={[templates, profile, resolution]} loading="Loading templates…" /></div>
    <PricingCardControls templates={activeTemplates} selectedTemplateId={selectedTemplateId} copies={copiesText} validUntil={validUntil} disabled={!ready || printing} cardCount={cards.length}
      onTemplateChange={(templateId) => change({ template: templateId, features: null, until: null })}
      onCopiesChange={(raw) => { setCopiesText(raw); if (validCopies(raw)) change({ copies: raw }); }}
      onValidUntilChange={(date) => change({ until: date || null })}
      onPrint={print} />
    {templates.data && !activeTemplates.length && <Notice>There is no active template. {user?.role === 'ADMIN' ? <Link to="/pricing-cards/templates" className="font-semibold underline">Open templates</Link> : 'Ask an admin to add one.'}</Notice>}
    {templateGone && <Notice>That template is no longer available. Choose another one.</Notice>}
    {product.data?.isActive === false && <Notice>This product is archived.</Notice>}
    {user?.role === 'ADMIN' && secretConfig.isError && <Notice>The staff price code choices could not be loaded. <button type="button" className="font-semibold underline" onClick={() => { void secretConfig.refetch(); }}>Retry</button></Notice>}
    {user?.role === 'ADMIN' && secretConfig.data?.settings?.showCodeOnLabel && <LabelSecretPrintControls englishOnly config={secretConfig.data} pricingPresetId={pricingPresetId} encodingPresetId={encodingPresetId} manualStages={manualStages} manualStagesEnabled={manualStagesEnabled} onPricingPresetChange={setPricingPresetId} onEncodingPresetChange={setEncodingPresetId} onManualStagesChange={setManualStages} onManualStagesEnabledChange={setManualStagesEnabled} onApply={applySecret} pending={secret.isPending} preview={payload ? secretControlsPreview(payload) : undefined} />}
    <CardTooSmall cards={fit.tooSmall} />
    <ThermalPrintWarning englishOnly template={selectedTemplate} />
    <BrowserPrintHint englishOnly />
    <ProductLabelWarnings englishOnly warnings={(result?.warnings ?? []) as never[]} />
    <div className="no-print"><ReadState reads={[card]} loading="Loading pricing card…" gone="This product no longer exists" back={{ to: '/products', label: 'Back to Products' }} /></div>
    {effectiveTemplate && profile.data && <PricingCardPage cards={cards} template={effectiveTemplate} shopProfile={profile.data} onFit={fit.report} />}
  </div>;
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p role="status" className="no-print rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{children}</p>;
}

function withParam(params: URLSearchParams, name: string, value: string) {
  const next = new URLSearchParams(params);
  next.set(name, value);
  return `?${next}`;
}

export function resolvePricingCardValidUntil(override: string | null, templateDays?: number | null, shopDays?: number, today = new Date()) {
  if (override) return override;
  const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  date.setUTCDate(date.getUTCDate() + (templateDays ?? shopDays ?? 0));
  return date.toISOString().slice(0, 10);
}

export async function printPricingCardAndSnapshot(options: { print: () => Promise<{ printed: boolean; error?: string }>; snapshot?: () => Promise<unknown>; onSnapshotError: () => void }) {
  const result = await options.print();
  if (result.printed && options.snapshot) {
    try { await options.snapshot(); } catch { options.onSnapshotError(); }
  }
  return result;
}

function activeDefaultTemplateId(templates: Array<{ id: string }>, preferred?: string | null) {
  return templates.some(({ id }) => id === preferred) ? preferred! : templates[0]?.id ?? '';
}

function snapshotInput(payload: PricingCardData, templateId: string, copies: number, hiddenPricingPresetId: string, encodingPresetId: string): RecordPricingCardPrintInput {
  const { internalPriceCode: _internal, secretPrice: _secret, features, brand, ...publicFields } = payload;
  return { productId: payload.id, templateId, snapshot: { ...publicFields, brand: snapshotBrand(brand), features: features?.map(({ iconSvg: _svg, ...feature }) => feature) }, validUntil: payload.validUntil, currencyCode: payload.currency?.code ?? 'USD', publicPrice: payload.cashPrice ?? '0.00', staffLabelCode: payload.staffLabelCode, barcodeValue: payload.barcodeValue, copiesPrinted: copies, hiddenPricingPresetId: hiddenPricingPresetId || null, encodingPresetId: encodingPresetId || null };
}

/**
 * The brand logo travels as a base64 data url, which on its own can exceed the
 * server's 8 KB snapshot cap and reject the print record. A snapshot is a record
 * of which brand printed, not a copy of its artwork — `hasLogo` says the rest.
 */
function snapshotBrand(brand: PricingCardData['brand']) {
  if (!brand || typeof brand === 'string') return brand;
  const { logoDataUrl: _logo, ...rest } = brand;
  return rest;
}

function secretControlsPreview(payload: PricingCardData) {
  return { ...payload, brand: typeof payload.brand === 'string' ? payload.brand : payload.brand?.displayName ?? null };
}
