import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../../components/ui';
import { GuardedModal } from '../../components/ui/GuardedModal';
import { RecordBranchLine, useCreateGuard } from '../branches/scope/branch-ui';
import { AddDepositForm } from './AddDepositForm';

/**
 * Add deposit, with the form in its window. A known customer's deposit goes to
 * their own branch; without one, a single branch must be selected first.
 */
export function AddDepositButton({ customer, branchId, variant = 'primary' }: {
  customer?: { id: string; name: string; phone: string };
  branchId?: string;
  variant?: 'primary' | 'secondary';
}) {
  const [open, setOpen] = useState(false);
  const guard = useCreateGuard();
  const blocked = !customer && guard.blocked;
  const close = () => setOpen(false);
  return <>
    <Button variant={variant} icon={<Plus />} disabled={blocked} title={blocked ? guard.reason : undefined} onClick={() => setOpen(true)}>Add deposit</Button>
    <GuardedModal isOpen={open} onClose={close} title="Add deposit / إضافة عربون" size="lg">
      <RecordBranchLine branchId={branchId} />
      <AddDepositForm customer={customer} onSuccess={close} />
    </GuardedModal>
  </>;
}
