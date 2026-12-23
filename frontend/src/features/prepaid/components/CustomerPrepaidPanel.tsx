import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { GuardedModal } from '../../../components/ui/GuardedModal';
import { CustomerPrepaidHistory } from './CustomerPrepaidHistory';
import { ConvertPrepaidDialog } from './ConvertPrepaidDialog';
import { PrepaidDetailsDialog } from './PrepaidDetailsDialog';
import { PrepaidErrorState, PrepaidLoadingState } from './PrepaidStates';
import { usePrepaidPurchases } from '../hooks/usePrepaidPurchases';
import { PrepaidPurchase } from '../types/prepaid.types';
import { CreatePrepaidPurchaseForm } from '../../customer-financial/components/CreatePrepaidPurchaseForm';
import { RecordDebtPaymentDialog } from '../../customer-financial/components/RecordDebtPaymentDialog';
import { FinancialSummaryCustomer } from '../../customer-financial/types/customer-financial.types';
import { toPrepaidPaymentTarget } from '../utils/prepaid-payment-target';
import { RecordBranchLine } from '../../branches/scope/branch-ui';
import { businessLabels, englishLabel } from '../../../shared/labels/business-labels';

interface CustomerPrepaidPanelProps {
  customer: FinancialSummaryCustomer;
  canMutate: boolean;
  onOpenInvoice?: (debtId: string) => void;
  onOpenPlan?: (planId: string) => void;
  branchId?: string;
}

/**
 * The prepaid section of a customer profile. Every prepaid purchase for the
 * customer is listed, so adding another one is an append, and the balance shown
 * is the backend total for the whole set rather than anything derived here.
 */
export const CustomerPrepaidPanel: React.FC<CustomerPrepaidPanelProps> = ({
  customer,
  canMutate,
  onOpenInvoice,
  onOpenPlan,
  branchId,
}) => {
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [detailsTarget, setDetailsTarget] = useState<PrepaidPurchase | null>(null);
  const [paymentTarget, setPaymentTarget] = useState<PrepaidPurchase | null>(null);
  const [convertTarget, setConvertTarget] = useState<PrepaidPurchase | null>(null);

  const { data, isLoading, isError, refetch } = usePrepaidPurchases({
    customerId: customer.id,
    status: 'ALL',
    sortBy: 'createdAt',
    sortOrder: 'desc',
    page: 1,
    pageSize: 100,
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          Money received in advance for items not yet handed over</p>
        {canMutate && (
          <button
            type="button"
            onClick={() => setIsAddOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {englishLabel(businessLabels.prepaid.addBill)}
          </button>
        )}
      </div>

      {isLoading && <PrepaidLoadingState />}
      {isError && <PrepaidErrorState onRetry={() => refetch()} />}

      {data && (
        <CustomerPrepaidHistory
          items={data.items}
          summary={data.summary}
          onViewDetails={setDetailsTarget}
          onRecordBill={canMutate ? setPaymentTarget : undefined}
          onConvert={canMutate ? setConvertTarget : undefined}
          onOpenInvoice={onOpenInvoice}
          onOpenPlan={onOpenPlan}
        />
      )}

      <GuardedModal
        isOpen={Boolean(convertTarget)}
        onClose={() => setConvertTarget(null)}
        title={businessLabels.prepaid.convert}
        maxWidth="max-w-2xl"
      >
        {convertTarget && (
          <>
          <RecordBranchLine branchId={convertTarget.branchId} />
          <ConvertPrepaidDialog
            item={convertTarget}
            onSuccess={(converted) => {
              setConvertTarget(null);
              if (converted.remainderDebtId) onOpenInvoice?.(converted.remainderDebtId);
              if (converted.remainderInstallmentPlanId) onOpenPlan?.(converted.remainderInstallmentPlanId);
            }}
          />
          </>
        )}
      </GuardedModal>

      <GuardedModal
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        title={englishLabel(businessLabels.prepaid.addBill)}
        maxWidth="max-w-2xl"
      >
        <RecordBranchLine branchId={branchId} />
        <CreatePrepaidPurchaseForm
          customer={customer}
          onBack={() => setIsAddOpen(false)}
          onSuccess={() => {
            setIsAddOpen(false);
            void refetch();
          }}
        />
      </GuardedModal>

      <GuardedModal
        isOpen={Boolean(detailsTarget)}
        onClose={() => setDetailsTarget(null)}
        title={englishLabel(businessLabels.prepaid.viewDetails)}
        maxWidth="max-w-lg"
      >
        {detailsTarget && (
          <>
          <RecordBranchLine branchId={detailsTarget.branchId} />
          <PrepaidDetailsDialog
            item={detailsTarget}
            canMutate={false}
            onEdit={() => undefined}
            onRecordPayment={() => undefined}
            onCancel={() => undefined}
            onOpenInvoice={onOpenInvoice ? (debtId) => {
              setDetailsTarget(null);
              onOpenInvoice(debtId);
            } : undefined}
          />
          </>
        )}
      </GuardedModal>

      <GuardedModal
        isOpen={Boolean(paymentTarget)}
        onClose={() => setPaymentTarget(null)}
        title={englishLabel(businessLabels.prepaid.recordPayment)}
        maxWidth="max-w-2xl"
      >
        {paymentTarget && (
          <>
          <RecordBranchLine branchId={paymentTarget.branchId} />
          <RecordDebtPaymentDialog
            customerId={customer.id}
            debt={toPrepaidPaymentTarget(paymentTarget)}
            contextVariant="prepaid"
            onSuccess={() => {
              setPaymentTarget(null);
              void refetch();
            }}
          />
          </>
        )}
      </GuardedModal>
    </div>
  );
};
