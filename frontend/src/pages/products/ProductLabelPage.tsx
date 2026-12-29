import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ArrowLeft, Printer } from 'lucide-react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/PageHeader';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { useLabelSecretConfiguration } from '../../features/pricing/hooks/usePricingPresets';
import { BrowserPrintHint } from '../../features/products/components/BrowserPrintHint';
import { printableSize } from '../../features/products/components/LabelNumberField';
import { LabelSecretPrintControls } from '../../features/products/components/LabelSecretPrintControls';
import { LabelTooSmall } from '../../features/products/components/LabelTooSmall';
import { ProductLabel } from '../../features/products/components/ProductLabel';
import { ProductLabelPrintSettings } from '../../features/products/components/ProductLabelPrintSettings';
import { ProductLabelWarnings } from '../../features/products/components/ProductLabelWarnings';
import { useBackOr } from '../../features/products/hooks/useBackOr';
import { useLabelFit } from '../../features/products/hooks/useLabelFit';
import { usePrintOnce } from '../../features/products/hooks/usePrintOnce';
import { useProduct, useProductLabel, useProductLabelSecretPreview } from '../../features/products/hooks/useProducts';
import { parseManualDiscountStages } from '../../features/products/utils/discount-stages';
import { loadProductLabelDimensions } from '../../features/products/utils/product-label-settings';
import { ReadProblem } from '../../features/treasury/extras-page';
import { useAuth } from '../../hooks/useAuth';

const MAX_COPIES = 40;
const validCopies = (raw: string) => /^\d+$/.test(raw) && Number(raw) >= 1 && Number(raw) <= MAX_COPIES;

export const ProductLabelPage: React.FC = () => {
  const { id = '' } = useParams();
  const back = useBackOr('/products');
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const [showPrice, setShowPrice] = useState(true);
  const [showCode, setShowCode] = useState(true);
  const fromAddress = params.get('copies') ?? '1';
  const [copiesText, setCopiesText] = useState(fromAddress);
  const copies = validCopies(fromAddress) ? Number(fromAddress) : 1;
  const [dimensions, setDimensions] = useState(loadProductLabelDimensions);
  const [pricingPresetId, setPricingPresetId] = useState('');
  const [encodingPresetId, setEncodingPresetId] = useState('');
  const [manualStages, setManualStages] = useState('');
  const [manualStagesEnabled, setManualStagesEnabled] = useState(false);
  const label = useProductLabel(id, showCode, showPrice);
  const product = useProduct(id);
  const config = useLabelSecretConfiguration();
  const override = useProductLabelSecretPreview();
  const resetOverride = override.reset;

  useEffect(() => {
    if (!config.data) return;
    setPricingPresetId(config.data.settings?.defaultPricingPresetId ?? '');
    setEncodingPresetId(config.data.settings?.defaultEncodingPresetId ?? '');
  }, [config.data]);
  useEffect(() => { resetOverride(); }, [id, showCode, showPrice, pricingPresetId, encodingPresetId, manualStages, manualStagesEnabled, resetOverride]);
  useEffect(() => { setManualStagesEnabled(false); setManualStages(''); }, [encodingPresetId]);

  const result = override.data ?? label.data;
  const copiesError = validCopies(copiesText) ? '' : `Enter a whole number from 1 to ${MAX_COPIES}`;
  const sizeOk = dimensions.autoFit || printableSize(dimensions.widthMm, dimensions.heightMm);
  const fit = useLabelFit(result ? [result.payload] : []);
  const canPrint = Boolean(result) && !copiesError && sizeOk && fit.ready;
  const printer = usePrintOnce(dimensions.autoFit ? null : dimensions);
  const changeCopies = (raw: string) => {
    setCopiesText(raw);
    if (validCopies(raw)) setParams((current) => { const next = new URLSearchParams(current); next.set('copies', raw); return next; }, { replace: true, state });
  };
  const applyOverride = () => override.mutate({ id, input: {
    includePriceCode: showCode, includePrice: showPrice, hiddenPricingPresetId: pricingPresetId, encodingPresetId,
    ...(manualStagesEnabled ? { manualDiscountStages: parseManualDiscountStages(manualStages) ?? undefined } : {}),
  } }, { onSuccess: (data) => {
    if (data.payload.staffLabelCode) toast.success('Staff price code updated for this print run');
    else toast('Applied, but no staff code was generated. See the warning below.', { icon: '⚠️' });
  }, onError: () => toast.error('Unable to apply the staff price selection. The preview is unchanged.') });

  return <div className="product-label-page space-y-4">
    <div className="no-print">
      <PageHeader
        title="Print label"
        description={result ? <span className="user-text" dir="auto">{result.payload.name}</span> : undefined}
        actions={<>
          <Button variant="secondary" icon={<ArrowLeft />} onClick={back}>Back</Button>
          <Button icon={<Printer />} disabled={!canPrint} isLoading={printer.printing} onClick={() => { void printer.print(); }}>Print</Button>
        </>}
      />
    </div>

    <div className="grid items-start gap-4 lg:grid-cols-[19rem_minmax(0,1fr)] print:block">
      {/* The settings column also carries the @page rule, which applies even while it is hidden on paper. */}
      <div className="no-print space-y-3">
        <label className="block rounded-lg border border-slate-200 bg-white p-3 text-xs font-medium text-slate-600">Copies
          <input type="number" min="1" max={MAX_COPIES} value={copiesText} aria-invalid={Boolean(copiesError)} onChange={(event) => changeCopies(event.target.value)} className="mt-1 block h-9 w-28 rounded-md border border-slate-300 px-2 text-sm" />
          {copiesError && <span role="alert" className="mt-1 block font-semibold text-red-700">{copiesError}</span>}
        </label>
        <ProductLabelPrintSettings dimensions={dimensions} onChange={setDimensions} showPrice={showPrice} onShowPriceChange={setShowPrice} showCode={showCode} onShowCodeChange={setShowCode} />
        {user?.role === 'ADMIN' && showCode && config.isError && (
          <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            The staff price code choices could not be loaded. <button type="button" className="font-semibold underline" onClick={() => { void config.refetch(); }}>Retry</button>
          </p>
        )}
        {user?.role === 'ADMIN' && showCode && result && config.data && config.data.settings?.showCodeOnLabel && <LabelSecretPrintControls englishOnly config={config.data} pricingPresetId={pricingPresetId} encodingPresetId={encodingPresetId} manualStages={manualStages} manualStagesEnabled={manualStagesEnabled} onPricingPresetChange={setPricingPresetId} onEncodingPresetChange={setEncodingPresetId} onManualStagesChange={setManualStages} onManualStagesEnabledChange={setManualStagesEnabled} onApply={applyOverride} pending={override.isPending} preview={result.payload} />}
        <BrowserPrintHint englishOnly />
      </div>

      <div className="min-w-0 space-y-3">
        {label.isError && (result
          ? <div className="no-print"><RefreshFailed englishOnly onRetry={() => { void label.refetch(); }} /></div>
          : <div className="no-print"><ReadProblem englishOnly error={label.error} retry={() => { void label.refetch(); }} goneText="This product no longer exists" back={{ to: '/products', label: 'Back to Products' }} /></div>)}
        {product.data?.isActive === false && <p role="status" className="no-print rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-900">This product is archived.</p>}
        <ProductLabelWarnings englishOnly warnings={result?.warnings ?? []} />
        {sizeOk && <LabelTooSmall labels={fit.tooSmall} />}
        {/* The frame is for the screen only: on paper nothing may move the labels. */}
        <div className="overflow-x-auto [@media_screen]:rounded-xl [@media_screen]:border [@media_screen]:border-slate-200 [@media_screen]:bg-slate-50 [@media_screen]:p-4 print:overflow-visible">
          <h2 className="no-print mb-3 text-sm font-semibold text-slate-800">Preview</h2>
          {label.isLoading && <p role="status" className="no-print py-8 text-center text-slate-500">Loading label…</p>}
          {result && <div className={`product-label-grid ${dimensions.autoFit ? 'product-label-grid-auto' : ''}`} style={{ '--label-width': `${dimensions.widthMm}mm` } as React.CSSProperties}>{Array.from({ length: copies }, (_, index) => <ProductLabel key={index} product={result.payload} dimensions={dimensions} onFit={fit.report} />)}</div>}
        </div>
      </div>
    </div>
  </div>;
};
