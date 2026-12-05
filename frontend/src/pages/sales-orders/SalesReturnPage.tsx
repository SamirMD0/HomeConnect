import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, EmptyState, SkeletonText, buttonClasses } from '../../components/ui';
import { DocumentActions } from '../../features/documents/components/DocumentActions';
import { DocumentPrintStyles } from '../../features/documents/components/DocumentPrintStyles';
import { SalesReturnDocument } from '../../features/documents/components/SalesReturnDocument';
import { useBusinessSettings } from '../../features/documents/hooks/useBusinessSettings';
import { useSalesReturn } from '../../features/documents/hooks/useSalesReturn';
import { ReverseReturnDialog } from '../../features/sales-orders/components/ReturnActionDialogs';
import { useAuth } from '../../hooks/useAuth';
import { DamagedReturnRecoveryPanel } from '../../features/sales-orders/components/DamagedReturnRecoveryPanel';

export function SalesReturnPage() {
  const { returnId = '' } = useParams<{ returnId: string }>();
  const result = useSalesReturn(returnId);
  const business = useBusinessSettings();
  const { user } = useAuth();
  const [reversing, setReversing] = useState(false);
  if (result.isLoading || business.isLoading) return <div className="mx-auto max-w-4xl rounded-lg bg-white p-8"><SkeletonText lines={10} /></div>;
  if (!result.data || !business.data) return <EmptyState title="Sales return unavailable / مستند المرتجع غير متوفر" description="The return or business settings could not be loaded." />;
  return <div className="document-route space-y-4"><DocumentPrintStyles /><div className="no-print mx-auto flex max-w-[210mm] justify-between gap-3"><Link to={`/sales-orders/${result.data.salesOrderId}`} className={buttonClasses('secondary')}><ArrowLeft className="h-4 w-4" /> Order / الطلب</Link><div className="flex gap-2">{user?.role === 'ADMIN' && !result.data.reversal && !result.data.reversesReturn && <Button variant="danger" onClick={() => setReversing(true)}>Reverse / عكس</Button>}<DocumentActions fileName={`sales-return-${result.data.returnNumber}.pdf`} /></div></div>{reversing && <ReverseReturnDialog salesReturn={result.data} onClose={() => setReversing(false)} />}{result.data.reversal && <p className="no-print mx-auto max-w-[210mm] rounded-md bg-red-50 p-3 text-sm text-red-800">This return was reversed / تم عكس هذا المرتجع: <Link className="font-semibold underline" to={`/sales-returns/${result.data.reversal.id}`}>{result.data.reversal.returnNumber}</Link></p>}<DamagedReturnRecoveryPanel salesReturn={result.data} /><SalesReturnDocument salesReturn={result.data} business={business.data} /></div>;
}
