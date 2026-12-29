import React, { useEffect, useMemo, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Modal } from '../../components/ui/Modal';
import { Card } from '../../components/ui/Card';
import { PageHeader } from '../../components/ui/PageHeader';
import { ProductPreviewPanel } from '../../features/products/components/ProductPreviewPanel';
import { ScannerQuickOrderDialog } from '../../features/sales-orders/components/ScannerQuickOrderDialog';
import { MobileScannerPanel } from '../../features/scanner/components/MobileScannerPanel';
import { RecentScansList } from '../../features/scanner/components/RecentScansList';
import { ScanFeedback } from '../../features/scanner/components/ScanFeedback';
import { ScannerSessionsList } from '../../features/scanner/components/ScannerSessionsList';
import { useRecentScans } from '../../features/scanner/hooks/useRecentScans';
import {
  useCreatePairingCode, useDisableLan, useEnableLan, useLanStatus, useRevokeSession, useScannerSessions,
} from '../../features/scanner/hooks/useScannerAdmin';
import { useScannerEvents } from '../../features/scanner/hooks/useScannerEvents';
import { useScannerLookup } from '../../features/scanner/hooks/useScannerLookup';
import { PairingCode } from '../../features/scanner/types/scanner.types';
import type { ScanLookupResult } from '../../features/scanner/types/scanner.types';
import { toRecentScanFromEvent } from '../../features/scanner/utils/scan-events';
import { canManageScanner } from '../../features/scanner/utils/scanner-admin';
import { resolveScanIntent } from '../../features/scanner/utils/scan-intent';
import { useSingleSubmit } from '../../components/ui/useSingleSubmit';
import { businessLabels } from '../../shared/labels/business-labels';
import { useAuth } from '../../hooks/useAuth';

const labels = businessLabels.scanner;
const clock = () => Date.now();

/** The server's own words for a refusal; a lost answer never claims nothing changed. */
export const scannerProblem = (error: unknown, fallback: string) => {
  const response = (error as { response?: { status?: number; data?: { error?: { message?: string } } } } | null)?.response;
  if (!response?.status || response.status >= 500) return `${fallback}: no answer from the server. Check the status before trying again. / لم يصل رد من الخادم.`;
  return `${fallback}: ${response.data?.error?.message ?? 'refused by the server'}`;
};

export const previewForDeskScan = (result: ScanLookupResult): ScanLookupResult | null =>
  result.status === 'FOUND' && result.product ? result : null;

/**
 * Only seeds the receiving form when the product is actually receivable, so a
 * product still awaiting its opening count opens an empty form rather than one
 * carrying a line the form would refuse.
 */
export const scannerReceivingRouteState = (productId: string, canPrefill: boolean) =>
  canPrefill ? { prefillReceivingProductId: productId } : undefined;

interface ScannerHubProductAreaProps {
  preview: { productId: string; alsoMatchedSku?: boolean } | null;
  quickOrderProductId: string | null;
  onClear: () => void;
  onOpenProduct: (productId: string) => void;
  onQuickOrder: (productId: string) => void;
  onReceiveStock: (productId: string, canPrefill: boolean) => void;
  onCloseQuickOrder: () => void;
}

/** Keeps the scanned-product workspace mounted while Quick Order opens over it. */
export const ScannerHubProductArea: React.FC<ScannerHubProductAreaProps> = ({
  preview,
  quickOrderProductId,
  onClear,
  onOpenProduct,
  onQuickOrder,
  onReceiveStock,
  onCloseQuickOrder,
}) => <>
  <ProductPreviewPanel
    productId={preview?.productId ?? null}
    alsoMatchedSku={preview?.alsoMatchedSku}
    onClear={onClear}
    onOpenProduct={onOpenProduct}
    onQuickOrder={onQuickOrder}
    onReceiveStock={onReceiveStock}
  />
  <ScannerQuickOrderDialog
    productId={quickOrderProductId}
    isOpen={quickOrderProductId !== null}
    onClose={onCloseQuickOrder}
  />
</>;

export const ScannerHubPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canManage = canManageScanner(user?.role);

  const lanStatus = useLanStatus();
  const sessions = useScannerSessions();
  const enableLan = useEnableLan();
  const disableLan = useDisableLan();
  const createCode = useCreatePairingCode();
  const revoke = useRevokeSession();

  const [pairingCode, setPairingCode] = useState<PairingCode | null>(null);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  // What the preview panel is showing: the latest desk scan, or an earlier scan
  // the user reopened from the history. Kept in the address, so Back returns to it.
  const [params, setParams] = useSearchParams();
  const previewId = params.get('product');
  const preview = useMemo(() => previewId ? { productId: previewId, alsoMatchedSku: params.get('also') === '1' } : null, [previewId, params]);
  const setPreview = (next: { productId: string; alsoMatchedSku?: boolean } | null) => setParams((current) => {
    const out = new URLSearchParams(current);
    out.delete('product');
    out.delete('also');
    if (next) out.set('product', next.productId);
    if (next?.alsoMatchedSku) out.set('also', '1');
    return out;
  }, { replace: true });
  const single = useSingleSubmit();
  const [quickOrderProductId, setQuickOrderProductId] = useState<string | null>(null);

  // Drives the pairing countdown. A second is the coarsest tick that still
  // reads as counting down.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!pairingCode) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [pairingCode]);

  // Kept per person: the next one to sign in on this PC starts with an empty list.
  const recentScans = useRecentScans(user ? `homeconnect.scanner-hub-scans.${user.id}` : undefined);
  const scanner = useScannerLookup({
    onScanRecorded: recentScans.add,
    onFound: (result) => {
      const found = previewForDeskScan(result);
      if (found?.product) setPreview({ productId: found.product.id, alsoMatchedSku: found.alsoMatchedSku });
    },
    // Typed text that is not a code falls through to the product catalogue
    // rather than being reported as an unreadable scan.
    onSearch: (term) => navigate(`/products?search=${encodeURIComponent(term)}`),
  });

  // The hub is the one place that shows phone scans as they happen, so polling
  // runs whenever it is open rather than behind a mode toggle.
  useScannerEvents({
    enabled: true,
    canOpenProduct: false,
    onPhoneScan: (event) => recentScans.add(toRecentScanFromEvent(event)),
  });

  const status = lanStatus.data;
  const sessionList = useMemo(() => sessions.data ?? [], [sessions.data]);

  // `single` keeps a double click to one request; a disabled button is too late.
  const generateCode = single(async () => {
    try {
      const code = await createCode.mutateAsync();
      setPairingCode(code);
      setNow(clock());
    } catch (error) { toast.error(scannerProblem(error, 'Could not generate a pairing code / تعذر إنشاء رمز الربط')); }
  });

  const enable = single(async () => {
    try { await enableLan.mutateAsync(); }
    catch (error) { toast.error(scannerProblem(error, 'Could not turn on the mobile scanner / تعذر التشغيل')); }
  });

  const doDisable = single(async () => {
    try {
      await disableLan.mutateAsync();
      setPairingCode(null);
      setConfirmDisable(false);
      toast.success('Mobile scanner turned off / تم إيقاف ماسح الهاتف');
    } catch (error) { toast.error(scannerProblem(error, 'Could not turn off the mobile scanner / تعذر الإيقاف')); }
  });

  const doRevoke = single(async (id: string) => {
    setRevokingId(id);
    try {
      await revoke.mutateAsync(id);
      toast.success('Device disconnected / تم فصل الجهاز');
    } catch (error) { toast.error(scannerProblem(error, 'Could not revoke the device / تعذر إلغاء الجهاز')); }
    finally { setRevokingId(null); }
  });

  return <div className="space-y-4">
    <PageHeader title={labels.hub} description={labels.hubSubtitle} icon={<ScanLine />} />

    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
      <div className="min-w-0 space-y-4">
        <Card dense>
          <label className="block">
            <span className="text-xs font-semibold text-slate-600">{labels.scanProduct}</span>
            <input
              value={search}
              autoFocus
              onChange={(event) => { setSearch(event.target.value); scanner.clear(); }}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); scanner.submit(search); setSearch(''); } }}
              placeholder="Scan barcode or SKU / امسح الباركود أو رمز المنتج"
              className="control"
            />
          </label>
          {resolveScanIntent(search).kind === 'SEARCH' && <p className="mt-1 text-xs text-slate-500">Not a barcode or product code: Enter searches products. / ليس رمزاً: اضغط Enter للبحث في المنتجات.</p>}
          <div className="mt-3">
            <ScanFeedback
              result={scanner.result}
              isLooking={scanner.isLooking}
              isError={scanner.isError}
              onRetry={scanner.retry}
              onManualSearch={() => navigate(`/products?search=${encodeURIComponent(scanner.result?.normalizedCode ?? '')}`)}
            />
          </div>
        </Card>

        <ScannerHubProductArea
          preview={preview}
          quickOrderProductId={quickOrderProductId}
          onClear={() => { setPreview(null); scanner.clear(); }}
          onOpenProduct={(id) => navigate(`/products?focus=${id}`)}
          onQuickOrder={setQuickOrderProductId}
          onReceiveStock={(id, canPrefill) => navigate('/inventory/receiving/new', { state: scannerReceivingRouteState(id, canPrefill) })}
          onCloseQuickOrder={() => setQuickOrderProductId(null)}
        />

        <RecentScansList
          scans={recentScans.scans}
          onPreview={(id) => setPreview({ productId: id })}
          onOpenProduct={(id) => navigate(`/products?focus=${id}`)}
          onClear={recentScans.clear}
        />
      </div>

      <div className="min-w-0 space-y-4">
        <MobileScannerPanel
          status={status}
          isLoading={lanStatus.isLoading}
          isError={lanStatus.isError}
          onRetry={() => { void lanStatus.refetch(); }}
          canManage={canManage}
          pairingCode={pairingCode}
          isEnabling={enableLan.isPending}
          isGeneratingCode={createCode.isPending}
          onEnable={() => { void enable(); }}
          onRequestDisable={() => setConfirmDisable(true)}
          onGenerateCode={() => { void generateCode(); }}
          now={now}
        />
        <ScannerSessionsList
          sessions={sessionList}
          isLoading={sessions.isLoading}
          isError={sessions.isError}
          onRetry={() => { void sessions.refetch(); }}
          canManage={canManage}
          onRevoke={(id) => { void doRevoke(id); }}
          revokingId={revokingId}
          now={now}
        />
      </div>
    </div>

    <Modal isOpen={confirmDisable} onClose={() => setConfirmDisable(false)} title={labels.disableLanTitle} size="sm">
      <div className="space-y-4">
        <p className="text-sm text-slate-600">{labels.disableLanWarning}</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setConfirmDisable(false)} className="rounded-lg border px-4 py-2 text-sm">
            {businessLabels.common.cancel}
          </button>
          <button type="button" onClick={() => { void doDisable(); }} disabled={disableLan.isPending} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {labels.disableLan}
          </button>
        </div>
      </div>
    </Modal>
  </div>;
};
