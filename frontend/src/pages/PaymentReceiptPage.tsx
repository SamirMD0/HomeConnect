import { Link, useParams } from 'react-router-dom';
import { Badge, DetailHeader, EmptyState, SkeletonText, buttonClasses } from '../components/ui';
import { RefreshFailed } from '../components/ui/RefreshFailed';
import { DocumentActions } from '../features/documents/components/DocumentActions';
import { formatDocumentMoney } from '../features/documents/components/DocumentMoney';
import { DocumentPrintStyles } from '../features/documents/components/DocumentPrintStyles';
import { PaymentReceiptDocument } from '../features/documents/components/PaymentReceiptDocument';
import { useBusinessSettings } from '../features/documents/hooks/useBusinessSettings';
import { usePaymentReceipt } from '../features/documents/hooks/usePaymentReceipt';
import { isRecordGone } from '../lib/record-gone';

export function PaymentReceiptPage() {
  const { paymentId = '' } = useParams<{ paymentId: string }>();
  const receipt = usePaymentReceipt(paymentId);
  const business = useBusinessSettings();
  if (receipt.isLoading || business.isLoading) return <div className="mx-auto max-w-4xl rounded-lg bg-white p-8"><SkeletonText lines={10} /></div>;
  // A failed refresh keeps a receipt already on screen, unless the server says it is gone.
  if (!receipt.data || !business.data || isRecordGone(receipt.error)) {
    return <EmptyState title="Receipt unavailable / الإيصال غير متوفر" description="The payment or business settings could not be loaded." action={<Link to="/ledger" className={buttonClasses('secondary')}>Back / رجوع</Link>} />;
  }
  const payment = receipt.data;
  return (
    <div className="document-route space-y-4">
      <DocumentPrintStyles />
      <div className="no-print mx-auto max-w-[210mm] space-y-3">
        {(receipt.isError || business.isError) && <RefreshFailed onRetry={() => { void receipt.refetch(); void business.refetch(); }} />}
        <DetailHeader
          backTo={payment.customer ? `/customers/${payment.customer.id}` : payment.sourceSalesOrder ? `/sales-orders/${payment.sourceSalesOrder.id}` : '/ledger'}
          backLabel="Back / رجوع"
          title="Payment receipt / إيصال دفع"
          status={payment.voidedAt ? <Badge tone="danger">Voided / ملغاة</Badge> : <Badge tone="success">Received / مقبوض</Badge>}
          subtitle={<>
            <bdi className="user-text">{payment.customer?.name ?? 'Walk-in / زبون عابر'}</bdi>
            {' · '}<bdi dir="ltr">{formatDocumentMoney(payment.totalAmount, payment.currency)}</bdi>
            {payment.reference && <>{' · '}<bdi className="user-text">{payment.reference}</bdi></>}
          </>}
          actions={<DocumentActions fileName={`payment-receipt-${payment.id}.pdf`} />}
        />
      </div>
      <PaymentReceiptDocument receipt={payment} business={business.data} />
    </div>
  );
}
