import { displayModel } from '../../../../../../shared/product-model';
import { Ban, FileCheck2, PencilLine, ReceiptText, ShieldCheck } from 'lucide-react';
import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { SupplierBills } from '../../../suppliers/components/SupplierBills';
import { Badge, Button, DetailHeader, FactGroup, Table, titleColumn, TablePanel, buttonClasses, type Column } from '../../../../components/ui';
import type { SupplierTransactionPrefill } from '../../../suppliers/components/SupplierTransactionFormDialog';
import type { SupplierReceiving, SupplierReceivingItem } from '../types/supplier-receiving.types';
import { StockScopeNote, useStockBranch } from '../../components/BranchStock';
import { useAuth } from '../../../../hooks/useAuth';
import { useSupplierReceiving } from '../hooks/useSupplierReceivings';
import { ReceivingMetadataDialog } from '../components/ReceivingMetadataDialog';
import { ReceivingVoidDialog } from '../components/ReceivingVoidDialog';
import { canCorrectReceiving, isReceivingVoided, receivingStatus, receivingStatusLabel } from '../utils/receiving-correction';
import { branchIdOf, useRecordBranch } from '../../../branches/scope/branch-ui';
import { formatBusinessDate } from '../../../customer-financial/utils/financial-format';

export function supplierDebtPrefillForReceiving(receiving: SupplierReceiving): SupplierTransactionPrefill {
  const identity = receiving.referenceNumber || receiving.receivedOn;
  return {
    type: 'SUPPLIER_DEBT',
    transactionDate: receiving.receivedOn,
    reference: receiving.referenceNumber ?? '',
    description: `Supplier receiving ${identity}`,
    supplierReceivingId: receiving.id,
  };
}

export const SupplierReceivingDetailPage: React.FC = () => {
  const { receivingId = '' } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const stockScope = useStockBranch();
  const query = useSupplierReceiving(receivingId);
  useRecordBranch(branchIdOf(query.data));
  const [editing, setEditing] = useState(false);
  const [voiding, setVoiding] = useState(false);
  if (query.isLoading) return <p className="rounded-xl border bg-white p-8 text-center text-slate-500">Loading receiving… / جارٍ تحميل المستند…</p>;
  if (query.isError || !query.data) return <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-700">Unable to load receiving document / تعذر تحميل مستند الإدخال</div>;
  const receiving = query.data;
  const voided = isReceivingVoided(receiving);
  const canCorrect = canCorrectReceiving(user?.role, receiving);
  const totalQuantity = (receiving.items ?? []).reduce((total, item) => total + item.quantity, 0);
  const linkedTransaction = receiving.transactions?.[0];
  const canRecordSupplierDebt = user?.role === 'ADMIN' && !voided && receiving.supplierId && receiving.supplier?.isActive && !linkedTransaction;
  return <div className="space-y-5">
    <DetailHeader
      backTo="/inventory/receiving"
      backLabel="Receiving history / سجل الإدخال"
      title="Receiving Document / مستند إدخال المخزون"
      subtitle={<bdi>{receiving.referenceNumber ?? formatBusinessDate(receiving.receivedOn)}</bdi>}
      status={<Badge tone={voided ? 'danger' : 'success'} icon={voided ? <Ban className="h-3.5 w-3.5" /> : <FileCheck2 className="h-3.5 w-3.5" />}>{receivingStatusLabel[receivingStatus(receiving)]}</Badge>}
      print
      actions={(canCorrect || canRecordSupplierDebt || (linkedTransaction && receiving.supplierId)) ? <>
        {canCorrect && <Button variant="secondary" icon={<PencilLine />} onClick={() => setEditing(true)}>Correct reference &amp; note / تعديل المرجع والملاحظة</Button>}
        {canCorrect && <Button variant="danger" icon={<Ban />} disabled={!stockScope.canWrite} onClick={() => setVoiding(true)}>Void receiving / إلغاء الإدخال</Button>}
        {canRecordSupplierDebt && <Button icon={<ReceiptText />} onClick={() => navigate(`/suppliers/${receiving.supplierId}`, { state: { prefillTransaction: supplierDebtPrefillForReceiving(receiving) } })}>Record supplier debt / تسجيل دين للمورد</Button>}
        {linkedTransaction && receiving.supplierId && <Link to={`/suppliers/${receiving.supplierId}`} className={buttonClasses('secondary')}><ReceiptText aria-hidden="true" className="size-4" />View linked supplier debt / عرض دين المورد المرتبط</Link>}
      </> : undefined}
    />

    <div className="no-print"><StockScopeNote /></div>
    {voided
      ? <div role="status" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <p className="flex items-center gap-2 font-semibold"><Ban className="h-5 w-5" />This receiving was voided and its stock has been reversed / تم إلغاء هذا المستند وعُكس مخزونه</p>
          <p className="mt-1">The document and its original stock movements are kept as history. / يُحتفظ بالمستند وحركات المخزون الأصلية كسجل تاريخي.</p>
          {receiving.voidReason && <p className="user-text mt-1" dir="auto">Reason / السبب: {receiving.voidReason}</p>}
          {receiving.voidedBy && <p className="mt-1 text-xs">Voided by {receiving.voidedBy.fullName} ({receiving.voidedBy.username}){receiving.voidedAt ? ` · ${new Date(receiving.voidedAt).toLocaleString('en-GB')}` : ''}</p>}
        </div>
      : <div role="status" className="no-print rounded-xl border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">
          <p className="flex items-center gap-2 font-semibold"><ShieldCheck className="h-5 w-5" />Posted receiving document / مستند إدخال مُرحّل</p>
          <p className="mt-1">This document has already changed stock, so its lines are never edited in place. Admins can correct it with controlled correction actions. / غيّر هذا المستند المخزون فعلًا، لذلك لا تُعدَّل بنوده مباشرة. يمكن للمدير تصحيحه من خلال إجراءات تصحيح آمنة.</p>
        </div>}

    <FactGroup title="Receipt details / تفاصيل المستند" facts={[
      { label: 'Supplier / المورد', value: <span dir="auto">{receiving.supplier?.name ?? 'No supplier / بدون مورّد'}</span> },
      { label: 'Received on / تاريخ الاستلام', value: formatBusinessDate(receiving.receivedOn) },
      { label: 'Reference / المرجع', value: <bdi>{receiving.referenceNumber ?? '—'}</bdi> },
      { label: 'Received by / المستلم', value: receiving.receivedBy ? `${receiving.receivedBy.fullName} (${receiving.receivedBy.username})` : '—' },
      { label: 'Created / تاريخ الإنشاء', value: new Date(receiving.createdAt).toLocaleString('en-GB') },
      ...(receiving.note ? [{ label: 'Note / الملاحظة', value: <span className="whitespace-pre-wrap" dir="auto">{receiving.note}</span> }] : []),
    ]} />

    <TablePanel
      toolbar={<h2 className="text-base font-semibold text-slate-900">Received products / المنتجات المستلمة</h2>}
      footer={<div className="flex justify-end gap-6 border-t border-slate-200 px-4 pt-3 text-base font-bold"><span>Total quantity / إجمالي الكمية</span><span data-testid="total-quantity" className="tabular-nums">{totalQuantity}</span></div>}
    >
      <Table framed={false} data={receiving.items ?? []} columns={itemColumns} keyExtractor={(item) => item.id} />
    </TablePanel>

    <div className="no-print"><SupplierBills receivingId={receiving.id} /></div>

    {Boolean(receiving.audits?.length) && <section className="overflow-hidden rounded-xl border border-slate-200 bg-white/85 shadow-sm">
      <div className="border-b border-slate-200 px-5 py-3"><h2 className="text-base font-semibold">Correction history / سجل التصحيحات</h2></div>
      <ul className="divide-y divide-slate-100">{receiving.audits?.map((entry) => <li key={entry.id} className="px-5 py-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2"><strong>{entry.action === 'VOID' ? 'Voided / إلغاء' : 'Reference & note corrected / تصحيح المرجع والملاحظة'}</strong><time className="text-xs text-slate-500">{new Date(entry.changedAt).toLocaleString('en-GB')}</time></div>
        <p className="user-text mt-1 text-slate-700" dir="auto">{entry.reason}</p>
        <p className="mt-1 text-xs text-slate-500">{entry.changedByName} ({entry.changedByUsername})</p>
      </li>)}</ul>
    </section>}

    {canCorrect && editing && <ReceivingMetadataDialog receiving={receiving} isOpen onClose={() => setEditing(false)} />}
    {canCorrect && voiding && <ReceivingVoidDialog receiving={receiving} isOpen onClose={() => setVoiding(false)} />}
  </div>;
};

/**
 * A reversed line keeps its original balances and states the reversal beneath
 * them, so the page never rewrites what the receipt originally did.
 */
const reversed = (item: SupplierReceivingItem) => (item.status ?? 'ACTIVE') === 'REVERSED';
const itemColumns: Column<SupplierReceivingItem>[] = [
  titleColumn({ header: 'Product / المنتج', text: (item) => item.product.name, name: (item) => <span className="user-text font-semibold text-slate-900" dir="auto">{item.product.name}</span> }),
  { header: 'Model', accessor: (item) => <span className="font-mono text-xs">{displayModel(item.product)}</span>, code: true },
  { header: 'Quantity / الكمية', accessor: (item) => <span className="font-bold">+{item.quantity}</span>, align: 'end' },
  { header: 'Stock change / تغير المخزون', align: 'end', accessor: (item) => <>
    <bdi dir="ltr">{item.stockMovement.quantityBefore} → {item.stockMovement.quantityAfter}</bdi>
    {item.stockMovement.warehouse && <bdi className="mt-0.5 block text-xs text-slate-500">{item.stockMovement.warehouse.name}</bdi>}
    {reversed(item) && item.reversalStockMovement && <span className="mt-0.5 block text-xs text-red-700">Reversed / معكوس: <bdi dir="ltr">{item.reversalStockMovement.quantityBefore} → {item.reversalStockMovement.quantityAfter}</bdi></span>}
  </> },
  { header: 'Line status / حالة البند', accessor: (item) => <Badge tone={reversed(item) ? 'danger' : 'success'}>{reversed(item) ? 'Reversed / معكوس' : 'Active / نشط'}</Badge> },
];
