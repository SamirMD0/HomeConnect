import { useMemo, useState } from 'react';
import { useLocation, useSearchParams, Link } from 'react-router-dom';
import { PageHeader } from '../../components/ui/PageHeader';
import { copiesFromParams, usePrintJobRun } from '../../features/print-jobs/usePrintJobRun';
import { BrowserPrintHint } from '../../features/products/components/BrowserPrintHint';
import { ProductLabelWarnings } from '../../features/products/components/ProductLabelWarnings';
import { useLabelFit } from '../../features/products/hooks/useLabelFit';
import { CardTooSmall } from '../../features/pricing-card/components/CardTooSmall';
import { usePrintOnce } from '../../features/products/hooks/usePrintOnce';
import { MAX_LABEL_SELECTION, parseLabelIds } from '../../features/products/utils/label-selection';
import { calculateLabelSheetLayout } from '../../features/products/utils/label-sheet-layout';
import { brandLogoUrlOf } from '../../features/pricing-card/components/PricingCard';
import { BackButton, ReadState } from '../../features/pricing-card/components/config-parts';
import { PricingCardControls, validCopies } from '../../features/pricing-card/components/PricingCardControls';
import { PricingCardPage } from '../../features/pricing-card/components/PricingCardPage';
import { usePricingCards } from '../../features/pricing-card/hooks/usePricingCard';
import { usePricingCardTemplates } from '../../features/pricing-card/hooks/usePricingCardTemplates';
import { useShopProfile } from '../../features/pricing-card/hooks/useShopProfile';
import { readOverrides } from '../../features/pricing-card/overrides/pricing-card-overrides';
import { useAuth } from '../../hooks/useAuth';
import { resolvePricingCardValidUntil } from './ProductPricingCardPage';

export function ProductPricingCardsPage() {
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const { user } = useAuth();
  const ids = useMemo(() => parseLabelIds(params.get('ids')), [params]);
  const profile = useShopProfile();
  const templates = usePricingCardTemplates(true);
  const activeTemplates = templates.data ?? [];
  // A phone print request names its template and copies in the URL; otherwise the page picks as before.
  const asked = params.get('template');
  const selectedTemplateId = asked ?? defaultTemplateId(activeTemplates, profile.data?.defaultPricingCardTemplateId);
  const selectedTemplate = activeTemplates.find(({ id }) => id === selectedTemplateId);
  const templateGone = Boolean(asked && templates.data && !selectedTemplate);
  const [copiesText, setCopiesText] = useState(() => params.get('printJob') ? String(copiesFromParams(params.get('copies'))) : params.get('copies') ?? '1');
  const copies = validCopies(copiesText) ? Number(copiesText) : 1;
  const validUntil = resolvePricingCardValidUntil(params.get('until'), selectedTemplate?.defaultValidityDays, profile.data?.defaultCardValidityDays);
  const cardsQuery = usePricingCards(ids, { templateId: selectedTemplate ? selectedTemplateId : '', validUntil, includePriceCode: true });
  const labels = cardsQuery.data?.labels ?? [];
  const logoUrl = profile.data?.logoDataUrl ?? null;
  const cards = useMemo(() => Array.from({ length: copies }, () => labels).flat().map((product) => ({ product, assets: { companyLogoUrl: logoUrl, brandLogoUrl: brandLogoUrlOf(product) } })), [copies, labels, logoUrl]);
  const sheetTemplate = selectedTemplate ? { ...selectedTemplate, paperMode: 'SHEET' as const, paperSize: 'A4' as const } : null;
  const widthMm = Number(selectedTemplate?.cardWidthMm ?? 0);
  const heightMm = Number(selectedTemplate?.cardHeightMm ?? 0);
  const layout = calculateLabelSheetLayout({ paper: 'A4', labelWidthMm: widthMm, labelHeightMm: heightMm, pageMarginMm: 8, labelGapMm: 3, columns: 'AUTO' }, cards.length);
  const fit = useLabelFit(labels);
  const ready = Boolean(fit.ready && sheetTemplate && profile.data && labels.length && !cardsQuery.isLoading && layout.canPrint && validCopies(copiesText));
  // Changes saved on one product's own card page apply there only, not to a batch.
  const tweaked = ids.filter((id) => Object.keys(readOverrides(`${user?.id}:${id}`)).length > 0).length;

  const change = (name: string, value: string) => setParams((current) => {
    const next = new URLSearchParams(current);
    if (value) next.set(name, value); else next.delete(name);
    return next;
  }, { replace: true, state });
  const printer = usePrintOnce(null);
  const run = usePrintJobRun({
    ready, print: printer.print, direct: false, englishOnly: true,
    blocked: templateGone ? 'The template of this request is no longer available.' : undefined,
  });

  return <div className="product-label-page space-y-4">
    <div className="no-print">
      <PageHeader
        title="Print pricing cards"
        description={labels.length ? `${cards.length} pricing card${cards.length === 1 ? '' : 's'} · ${layout.pages} page${layout.pages === 1 ? '' : 's'} on A4` : undefined}
        actions={<BackButton to="/products" />}
      />
    </div>
    {run.banner}
    <div className="no-print space-y-3">
      <ReadState reads={[templates, profile]} loading="Loading templates…" />
    </div>
    {ids.length > 0 && <PricingCardControls
      templates={activeTemplates}
      selectedTemplateId={selectedTemplateId}
      copies={copiesText}
      validUntil={validUntil}
      paper="A4"
      disabled={!ready || printer.printing}
      cardCount={cards.length}
      onTemplateChange={(id) => setParams((current) => { const next = new URLSearchParams(current); next.set('template', id); next.delete('until'); return next; }, { replace: true, state })}
      onCopiesChange={(raw) => { setCopiesText(raw); if (validCopies(raw)) change('copies', raw); }}
      onValidUntilChange={(date) => change('until', date)}
      onPrint={() => { void printer.print(); }}
    />}
    {templates.data && !activeTemplates.length && <Notice>There is no active template. {user?.role === 'ADMIN' ? <Link to="/pricing-cards/templates" className="font-semibold underline">Open templates</Link> : 'Ask an admin to add one.'}</Notice>}
    {templateGone && <Notice>That template is no longer available. Choose another one.</Notice>}
    {!ids.length && <Notice>No products are selected. Choose products in the list first. <Link to="/products" className="font-semibold underline">Go to Products</Link></Notice>}
    {ids.length >= MAX_LABEL_SELECTION && <Notice>A print run is limited to {MAX_LABEL_SELECTION} products.</Notice>}
    {tweaked > 0 && <Notice>{tweaked} product{tweaked === 1 ? ' has' : 's have'} card changes of its own. A batch prints the template as it is.</Notice>}
    {selectedTemplate && ids.length > 0 && <div className="no-print"><ReadState reads={[cardsQuery]} loading="Loading pricing cards…" gone="These products no longer exist" /></div>}
    {cardsQuery.data && !labels.length && <Notice>No printable products were found. <Link to="/products" className="font-semibold underline">Go to Products</Link></Notice>}
    {labels.length > 0 && sheetTemplate && !layout.canPrint && <Notice>This card is too large for an A4 sheet. Choose a smaller template.</Notice>}
    <CardTooSmall cards={fit.tooSmall} />
    <BrowserPrintHint englishOnly />
    <ProductLabelWarnings englishOnly warnings={(cardsQuery.data?.warnings ?? []) as never[]} />
    {sheetTemplate && profile.data && <PricingCardPage cards={cards} template={sheetTemplate} shopProfile={profile.data} layout={layout} pageMarginMm={8} cardGapMm={3} showCutGuides onFit={fit.report} />}
  </div>;
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p role="status" className="no-print rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{children}</p>;
}

function defaultTemplateId(templates: Array<{ id: string }>, preferred?: string | null) {
  return templates.some(({ id }) => id === preferred) ? preferred! : templates[0]?.id ?? '';
}
