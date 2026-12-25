import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge, Button, DetailHeader, EmptyState, SkeletonText, buttonClasses } from '../../components/ui';
import { RefreshFailed } from '../../components/ui/RefreshFailed';
import { branchIdOf, RecordBranchLine, useRecordBranch } from '../../features/branches/scope/branch-ui';
import { DocumentActions } from '../../features/documents/components/DocumentActions';
import { DocumentPrintStyles } from '../../features/documents/components/DocumentPrintStyles';
import { SalesReturnDocument } from '../../features/documents/components/SalesReturnDocument';
import { useBusinessSettings } from '../../features/documents/hooks/useBusinessSettings';
import { useSalesReturn } from '../../features/documents/hooks/useSalesReturn';
import { DamagedReturnRecoveryPanel } from '../../features/sales-orders/components/DamagedReturnRecoveryPanel';
import { ReverseReturnDialog } from '../../features/sales-orders/components/ReturnActionDialogs';
import { ReturnBreakdown } from '../../features/sales-orders/components/ReturnBreakdown';
import { useAuth } from '../../hooks/useAuth';
import { isRecordGone } from '../../lib/record-gone';

export function SalesReturnPage() {
  const { returnId = '' } = useParams<{ returnId: string }>();
  const result = useSalesReturn(returnId);
  const business = useBusinessSettings();
  const { user } = useAuth();
  useRecordBranch(branchIdOf(result.data));
  // The return being reversed, so going Back to another one never carries the dialog over.
  const [reversing, setReversing] = useState<string | null>(null);
  const retry = () => { void result.refetch(); void business.refetch(); };

  if (result.isLoading || business.isLoading) return <div className="mx-auto max-w-4xl rounded-lg bg-white p-8"><SkeletonText lines={10} /></div>;
  const gone = isRecordGone(result.error);
  if (gone || !result.data || !business.data) return <EmptyState
    title="Sales return unavailable / مستند المرتجع غير متوفر"
    description={gone ? 'It may have been removed, or it belongs to another branch.' : 'The return or business settings could not be loaded.'}
    action={<div className="flex gap-2">{!gone && <Button onClick={retry}>Retry</Button>}<Link to="/sales-returns" className={buttonClasses('secondary')}>Back to returns / المرتجعات</Link></div>}
  />;

  const salesReturn = result.data;
  const status = salesReturn.reversal ? <Badge tone="danger">Reversed / معكوس</Badge>
    : salesReturn.reversesReturn ? <Badge tone="neutral">Reversal / عكس مرتجع</Badge>
      : <Badge tone="success">Posted / مسجّل</Badge>;
  return <div className="document-route space-y-4">
    <DocumentPrintStyles />
    <div className="no-print mx-auto max-w-[210mm] space-y-3">
      <DetailHeader
        backTo={`/sales-orders/${salesReturn.salesOrderId}`}
        backLabel="Order / الطلب"
        title={<>Sales return / مرتجع <bdi dir="ltr">{salesReturn.returnNumber}</bdi></>}
        status={status}
        actions={<>
          {user?.role === 'ADMIN' && !salesReturn.reversal && !salesReturn.reversesReturn && <Button variant="danger" onClick={() => setReversing(salesReturn.id)}>Reverse / عكس</Button>}
          <DocumentActions fileName={`sales-return-${salesReturn.returnNumber}.pdf`} />
        </>}
      />
      <RecordBranchLine branchId={salesReturn.branchId} />
      {(result.isError || business.isError) && <RefreshFailed onRetry={retry} />}
      {salesReturn.reversal && <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">This return was reversed / تم عكس هذا المرتجع: <Link className="font-semibold underline" to={`/sales-returns/${salesReturn.reversal.id}`}><bdi dir="ltr">{salesReturn.reversal.returnNumber}</bdi></Link></p>}
      {salesReturn.reversesReturn && <p className="rounded-md bg-slate-100 p-3 text-sm text-slate-800">This document reverses / يعكس المرتجع: <Link className="font-semibold text-brand-700 underline" to={`/sales-returns/${salesReturn.reversesReturn.id}`}><bdi dir="ltr">{salesReturn.reversesReturn.returnNumber}</bdi></Link></p>}
    </div>
    {reversing === salesReturn.id && <ReverseReturnDialog salesReturn={salesReturn} onClose={() => setReversing(null)} />}
    <ReturnBreakdown salesReturn={salesReturn} />
    <DamagedReturnRecoveryPanel salesReturn={salesReturn} />
    <SalesReturnDocument salesReturn={salesReturn} business={business.data} />
  </div>;
}
