import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { DetailHeader } from '../../../../components/ui';
import { StockScopeNote, useStockBranch } from '../../components/BranchStock';
import { SupplierReceivingForm, receivingPrefillFromRouteState } from '../components/SupplierReceivingForm';

export const NewSupplierReceivingPage: React.FC = () => {
  const scope = useStockBranch();
  const location = useLocation();
  // Scanner hand-off. Absent for a direct visit, which starts an empty form.
  const prefill = receivingPrefillFromRouteState(location.state);
  // Once open, the form is only hidden while no single branch is chosen, so a switch loses nothing typed.
  const [started, setStarted] = useState(scope.canWrite);
  if (scope.canWrite && !started) setStarted(true);

  return <div className="space-y-5">
    <DetailHeader
      backTo="/inventory/receiving"
      backLabel="Receiving history / سجل الإدخال"
      title="Receive Stock / إدخال إلى المخزون"
      subtitle="Record physical stock received. This does not create supplier debt or payment / سجّل المخزون المستلم فعليًا دون إنشاء دين أو دفعة للمورد"
    />
    {prefill && <p role="status" className="rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm text-brand-900">Scanned product added to the first line / تمت إضافة المنتج الممسوح إلى السطر الأول</p>}
    <StockScopeNote />
    {started && <div hidden={!scope.canWrite}><SupplierReceivingForm prefill={prefill} /></div>}
  </div>;
};
