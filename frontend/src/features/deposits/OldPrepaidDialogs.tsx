import { useState } from 'react';
import { GuardedModal } from '../../components/ui/GuardedModal';
import { businessLabels } from '../../shared/labels/business-labels';
import { RecordBranchLine } from '../branches/scope/branch-ui';
import { RecordDebtPaymentDialog } from '../customer-financial/components/RecordDebtPaymentDialog';
import { ConvertPrepaidDialog } from '../prepaid/components/ConvertPrepaidDialog';
import { DeliverPrepaidDialog } from '../prepaid/components/DeliverPrepaidDialog';
import { EditPrepaidPurchaseDialog } from '../prepaid/components/EditPrepaidPurchaseDialog';
import { PrepaidDetailsDialog } from '../prepaid/components/PrepaidDetailsDialog';
import { RevertPrepaidDeliveryDialog } from '../prepaid/components/RevertPrepaidDeliveryDialog';
import { usePrepaidPurchase } from '../prepaid/hooks/usePrepaidPurchases';
import type { PrepaidPurchase } from '../prepaid/types/prepaid.types';
import { toPrepaidPaymentTarget } from '../prepaid/utils/prepaid-payment-target';
import { QueryState } from '../treasury/ExtrasUI';
import { useTreasuryContext } from '../treasury/hooks';
import type { DepositRow } from './deposits.types';

type Step = 'view' | 'deliver' | 'convert' | 'edit' | 'payment' | 'revert';
const titles: Record<Step, string> = {
  view: businessLabels.prepaid.viewDetails,
  deliver: businessLabels.prepaid.markDelivered,
  convert: businessLabels.prepaid.convert,
  edit: businessLabels.prepaid.editPurchase,
  payment: businessLabels.prepaid.recordPayment,
  revert: businessLabels.prepaid.revertDelivery,
};

/** The windows of a deposit made before the redesign, when it was a prepaid purchase. */
export function OldPrepaidDialogs({ row, start, onClose }: { row: DepositRow; start: 'view' | 'deliver' | 'convert'; onClose: () => void }) {
  const { admin } = useTreasuryContext();
  const [step, setStep] = useState<Step>(start);
  const record = usePrepaidPurchase(row.id);
  return (
    // A new step is a new window: nothing typed in the last one counts as a draft of this one.
    <GuardedModal key={step} isOpen title={titles[step]} maxWidth="max-w-lg" onClose={onClose}>
      <RecordBranchLine branchId={row.branchId} />
      <QueryState pending={record.isPending} error={record.data ? null : record.error} retry={() => void record.refetch()} />
      {record.data && <OldStep step={step} item={record.data} admin={admin} go={setStep} onClose={onClose} />}
    </GuardedModal>
  );
}

function OldStep({ step, item, admin, go, onClose }: { step: Step; item: PrepaidPurchase; admin: boolean; go: (step: Step) => void; onClose: () => void }) {
  switch (step) {
    case 'deliver': return <DeliverPrepaidDialog item={item} onSuccess={onClose} />;
    case 'convert': return <ConvertPrepaidDialog item={item} onSuccess={() => go('view')} />;
    case 'edit': return <EditPrepaidPurchaseDialog item={item} onSuccess={onClose} />;
    case 'payment': return <RecordDebtPaymentDialog customerId={item.customer.id} debt={toPrepaidPaymentTarget(item)} contextVariant="prepaid" onSuccess={onClose} />;
    case 'revert': return <RevertPrepaidDeliveryDialog item={item} onSuccess={onClose} />;
    default: return (
      <PrepaidDetailsDialog item={item} canMutate={admin} onEdit={() => go('edit')} onRecordPayment={() => go('payment')} onRevertDelivery={() => go('revert')} />
    );
  }
}
