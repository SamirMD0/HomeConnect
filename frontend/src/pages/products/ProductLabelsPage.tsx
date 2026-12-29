import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Printer } from 'lucide-react';
import toast from 'react-hot-toast';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/PageHeader';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { copiesFromParams, usePrintJobRun } from '../../features/print-jobs/usePrintJobRun';
import { useLabelSecretConfiguration } from '../../features/pricing/hooks/usePricingPresets';
import { BrowserPrintHint } from '../../features/products/components/BrowserPrintHint';
import { ExportPdfButton } from '../../features/products/components/ExportPdfButton';
import { printableSize } from '../../features/products/components/LabelNumberField';
import { LabelSecretPrintControls } from '../../features/products/components/LabelSecretPrintControls';
import { LabelSheetLayoutControls } from '../../features/products/components/LabelSheetLayoutControls';
import { LabelTooSmall } from '../../features/products/components/LabelTooSmall';
import { ProductLabelSheet } from '../../features/products/components/ProductLabelSheet';
import { ProductLabelWarnings } from '../../features/products/components/ProductLabelWarnings';
import { useBackOr } from '../../features/products/hooks/useBackOr';
import { useLabelFit } from '../../features/products/hooks/useLabelFit';
import { usePrintOnce } from '../../features/products/hooks/usePrintOnce';
import { useProductLabels, useProductLabelsSecretPreview } from '../../features/products/hooks/useProducts';
import { parseManualDiscountStages } from '../../features/products/utils/discount-stages';
import { MAX_LABEL_SELECTION, parseLabelIds } from '../../features/products/utils/label-selection';
import { calculateLabelSheetLayout } from '../../features/products/utils/label-sheet-layout';
import { canPrintLabelsDirectly } from '../../features/products/utils/print-labels';
import { loadProductLabelSheetSettings } from '../../features/products/utils/product-label-settings';
import { ReadProblem } from '../../features/treasury/extras-page';
import { useAuth } from '../../hooks/useAuth';

export const ProductLabelsPage: React.FC = () => {
  const back = useBackOr('/products');
  const navigate = useNavigate();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const ids = useMemo(() => parseLabelIds(params.get('ids')), [params]);

  const [settings, setSettings] = useState(loadProductLabelSheetSettings);
  const [showPrice, setShowPrice] = useState(true);
  const [showPriceCode, setShowPriceCode] = useState(true);
  const [pricingPresetId, setPricingPresetId] = useState('');
  const [encodingPresetId, setEncodingPresetId] = useState('');
  const [manualStages, setManualStages] = useState('');
  const [manualStagesEnabled, setManualStagesEnabled] = useState(false);

  const labels = useProductLabels(ids, showPriceCode, showPrice);
  const config = useLabelSecretConfiguration();
  const override = useProductLabelsSecretPreview();
  const resetOverride = override.reset;
  useEffect(() => {
    if (!config.data) return;
    setPricingPresetId(config.data.settings?.defaultPricingPresetId ?? '');
    setEncodingPresetId(config.data.settings?.defaultEncodingPresetId ?? '');
  }, [config.data]);
  useEffect(() => { resetOverride(); }, [ids, showPriceCode, showPrice, pricingPresetId, encodingPresetId, manualStages, manualStagesEnabled, resetOverride]);
  useEffect(() => { setManualStagesEnabled(false); setManualStages(''); }, [encodingPresetId]);
  const result = override.data ?? labels.data;
  // A phone print request asks for several copies of each label.
  const copies = copiesFromParams(params.get('copies'));
  const items = useMemo(() => (result?.labels ?? []).flatMap((label) => Array.from({ length: copies }, () => label)), [result?.labels, copies]);
  const layout = calculateLabelSheetLayout(settings, items.length);
  const sizeOk = printableSize(settings.labelWidthMm, settings.labelHeightMm);
  const fit = useLabelFit(result?.labels ?? []);
  const canOutput = items.length > 0 && !labels.isLoading && sizeOk && fit.ready && (settings.mode === 'STICKER' || layout.canPrint);
  const printSize = settings.mode === 'STICKER' ? { widthMm: settings.labelWidthMm, heightMm: settings.labelHeightMm } : null;
  const printer = usePrintOnce(printSize);
  // Fewer labels than the request asked for: the person confirms rather than the request closing by itself.
  const excluded = (result?.warnings ?? []).some((warning) => warning.code === 'ARCHIVED_EXCLUDED' || warning.code === 'NOT_FOUND');
  const run = usePrintJobRun({
    ready: canOutput, print: printer.print, direct: Boolean(printSize) && canPrintLabelsDirectly() && !excluded, englishOnly: true,
    blocked: result && !canOutput ? 'Nothing can be printed yet. See the message below.' : undefined,
  });
  const applyOverride = () => override.mutate({
    ids, includeArchived: false, includePriceCode: showPriceCode, includePrice: showPrice, hiddenPricingPresetId: pricingPresetId, encodingPresetId,
    ...(manualStagesEnabled ? { manualDiscountStages: parseManualDiscountStages(manualStages) ?? undefined } : {}),
  }, { onSuccess: (data) => {
    if (data.labels.some((label) => label.staffLabelCode)) toast.success('Staff price code updated for this print run');
    else toast('Applied, but no staff code was generated. See the warning below.', { icon: '⚠️' });
  }, onError: () => toast.error('Unable to apply the staff price selection. The preview is unchanged.') });

  return (
    <div className="product-label-page space-y-4">
      <div className="no-print">
        <PageHeader
          title="Print labels"
          description={result ? `${items.length} label${items.length === 1 ? '' : 's'}` : undefined}
          actions={<>
            <Button variant="secondary" icon={<ArrowLeft />} onClick={back}>Back</Button>
            <ExportPdfButton englishOnly disabled={!canOutput} paper={settings.paper} labelCount={items.length} />
            <Button icon={<Printer />} disabled={!canOutput} isLoading={printer.printing} onClick={() => { void printer.print(); }}>Print</Button>
          </>}
        />
      </div>

      {run.banner}

      <div className="grid items-start gap-4 lg:grid-cols-[19rem_minmax(0,1fr)] print:block">
        {/* The settings column also carries the @page rule, which applies even while it is hidden on paper. */}
        <div className="no-print space-y-3">
          <LabelSheetLayoutControls
            settings={settings}
            onChange={setSettings}
            layout={layout}
            showPrice={showPrice}
            onShowPriceChange={setShowPrice}
            showPriceCode={showPriceCode}
            onShowPriceCodeChange={setShowPriceCode}
          />
          {user?.role === 'ADMIN' && showPriceCode && config.isError && (
            <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              The staff price code choices could not be loaded. <button type="button" className="font-semibold underline" onClick={() => { void config.refetch(); }}>Retry</button>
            </p>
          )}
          {user?.role === 'ADMIN' && showPriceCode && config.data && config.data.settings?.showCodeOnLabel && <LabelSecretPrintControls englishOnly config={config.data} pricingPresetId={pricingPresetId} encodingPresetId={encodingPresetId} manualStages={manualStages} manualStagesEnabled={manualStagesEnabled} onPricingPresetChange={setPricingPresetId} onEncodingPresetChange={setEncodingPresetId} onManualStagesChange={setManualStages} onManualStagesEnabledChange={setManualStagesEnabled} onApply={applyOverride} pending={override.isPending} preview={items[0]} />}
          <BrowserPrintHint englishOnly />
        </div>

        <div className="min-w-0 space-y-3">
          {ids.length >= MAX_LABEL_SELECTION && (
            <p role="status" className="no-print rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">
              A print run is limited to {MAX_LABEL_SELECTION} labels.
            </p>
          )}
          {labels.isError && (result
            ? <div className="no-print"><RefreshFailed englishOnly onRetry={() => { void labels.refetch(); }} /></div>
            : <div className="no-print"><ReadProblem englishOnly error={labels.error} retry={() => { void labels.refetch(); }} goneText="These products no longer exist" /></div>)}
          {!labels.isLoading && !labels.isError && !items.length && (
            <div className="no-print rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-800">
              <p className="font-medium">{ids.length ? 'No printable labels were found.' : 'No products are selected. Choose products in the list first.'}</p>
              <button type="button" onClick={() => navigate('/products')} className="mt-2 text-sm font-semibold underline">Go to Products</button>
            </div>
          )}
          <ProductLabelWarnings englishOnly warnings={result?.warnings ?? []} />

          {sizeOk && <LabelTooSmall labels={fit.tooSmall} />}
          {/* The frame is for the screen only: on paper nothing may move the labels. */}
          <div className="[@media_screen]:rounded-xl [@media_screen]:border [@media_screen]:border-slate-200 [@media_screen]:bg-slate-50 [@media_screen]:p-4">
            <h2 className="no-print mb-3 text-sm font-semibold text-slate-800">Preview</h2>
            {labels.isLoading && <p role="status" className="no-print py-8 text-center text-slate-500">Loading labels…</p>}
            <ProductLabelSheet labels={items} settings={settings} layout={layout} onFit={fit.report} />
          </div>
        </div>
      </div>
    </div>
  );
};
