import React, { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Modal } from '../../../components/ui/Modal';
import { normalizeFinancialError } from '../../customer-financial/utils/financial-form-errors';
import { DestinationField } from '../../treasury/DestinationField';
import type { ProtectedActionInput, SupplierTransaction } from '../types/supplier.types';
export const SupplierActionDialog: React.FC<{ open: boolean; title: string; confirmLabel: string; onClose: () => void; onConfirm: (input: ProtectedActionInput) => Promise<unknown>; transaction?: SupplierTransaction }> = ({ open, title, confirmLabel, onClose, onConfirm, transaction }) => {
  const [reason, setReason] = useState(''); const [pending, setPending] = useState(false); const [treasuryBoxId, setTreasuryBoxId] = useState<string>();
  useEffect(() => { setTreasuryBoxId(undefined); setReason(''); }, [open, transaction?.id]);
  async function submit(event: React.FormEvent) { event.preventDefault(); setPending(true); try { await onConfirm({ reason: reason.trim() || undefined, ...(treasuryBoxId ? { treasuryBoxId } : {}) }); onClose(); } catch (error) { toast.error(normalizeFinancialError(error).message); } finally { setPending(false); } }
  return <Modal isOpen={open} onClose={onClose} title={title}><form onSubmit={submit} className="space-y-4">
    {open && transaction?.type === 'SUPPLIER_PAYMENT' && <><p className="text-sm text-slate-600">Blank keeps the original box. A removal reverses the payout; restoration posts a new payout. / الاختيار الفارغ يبقي الصندوق الأصلي. الحذف يعكس الصرف والاستعادة تنشئ صرفاً جديداً.</p><DestinationField method={transaction.status === 'REMOVED' ? transaction.paymentMethod ?? 'CASH' : 'CASH'} direction="reversal" currency={transaction.currency ?? 'USD'} value={treasuryBoxId} onChange={setTreasuryBoxId} /></>}
    <label className="block text-sm font-semibold">Reason (optional) / السبب (اختياري)<textarea dir="auto" value={reason} onChange={e => setReason(e.target.value)} placeholder="Saved to the audit history" className="user-text-input mt-1 w-full rounded-md border border-slate-300 p-3" /></label><button disabled={pending} className="w-full rounded-md bg-red-600 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{pending ? 'Working… / جارٍ التنفيذ' : confirmLabel}</button>
  </form></Modal>;
};
