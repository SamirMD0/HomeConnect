import React from 'react';
import { Link } from 'react-router-dom';
import type { StockMovement } from '../types/inventory.types';
import { formatBusinessDate } from '../../customer-financial/utils/financial-format';

const MOVEMENT_LABELS: Partial<Record<StockMovement['movementType'], string>> = {
  OPENING_BALANCE: 'First opening count / أول جرد افتتاحي',
  MANUAL_ADD: 'Stock added / إضافة مخزون',
  MANUAL_REMOVE: 'Stock removed / إخراج مخزون',
  STOCK_COUNT: 'Branch stock count / جرد مخزون الفرع',
  DAMAGE_LOSS: 'Damage or loss / تلف أو فقدان',
  RETURN_TO_STOCK: 'Returned to stock / إعادة إلى المخزون',
  SALE_FULFILLMENT: 'Sale stock deduction / إخراج مخزون للبيع',
  SALE_CANCEL_RESTORE: 'Sale stock restored / إعادة مخزون البيع',
  SERVICE_PART_USED: 'Service part used / قطعة مستخدمة للصيانة',
  BRANCH_OPENING: 'Branch opening count / جرد افتتاحي للفرع',
  STOCK_PLACEMENT: 'Stock placed / توزيع مخزون',
  UNASSIGNED_ADD: 'Restore to unassigned / إعادة لغير الموزع',
  UNASSIGNED_REMOVE: 'Remove from unassigned / إخراج من غير الموزع',
  UNASSIGNED_WRITE_OFF: 'Missing stock written off / شطب مخزون مفقود',
  TRANSFER_OUT: 'Transfer sent / تحويل مرسل',
  TRANSFER_IN: 'Transfer received / تحويل مستلم',
  TRANSFER_CANCEL: 'Transfer cancelled / تحويل ملغى',
  PURCHASE_RECEIPT: 'Supplier Receipt / إدخال من مورد',
  PURCHASE_RECEIPT_REVERSAL: 'Supplier Receipt Reversed / عكس إدخال من مورد',
  SALE_RETURN_SELLABLE: 'Sales Return / مرتجع مبيعات',
  SALE_RETURN_REVERSAL: 'Sales Return Reversed / عكس مرتجع مبيعات',
};

export const movementTypeLabel = (type: StockMovement['movementType']): string =>
  MOVEMENT_LABELS[type] ?? type.replaceAll('_', ' ');

export const MovementHistory: React.FC<{ movements: StockMovement[]; emptyLabel?: string }> = ({ movements, emptyLabel = 'No stock movements / لا توجد حركات مخزون' }) => movements.length
  ? <div className="divide-y divide-slate-100">{movements.map((movement) => { const sourceOrder = movement.salesFulfillmentMovement?.salesOrder ?? movement.salesFulfillmentReversalMovement?.salesOrder; const receipt = movement.receivingMetadata; return <article key={movement.id} className="py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><strong>{movementTypeLabel(movement.movementType)}</strong><time className="text-xs text-slate-500">{new Date(movement.createdAt).toLocaleString('en-GB')}</time></div>
      <p className="mt-1 text-xs text-slate-600">Branch / الفرع: <bdi>{movement.branch?.name ?? (movement.branchId ? 'Branch unavailable' : movement.movementType.startsWith('UNASSIGNED_') ? 'Unassigned / غير موزع' : 'Before branch stock / قبل مخزون الفروع')}</bdi></p>
      <p className="mt-1 font-semibold tabular-nums" dir="ltr">{movement.quantityBefore} → {movement.quantityAfter} <span className={movement.quantityChange > 0 ? 'text-brand-700' : movement.quantityChange < 0 ? 'text-red-700' : 'text-slate-500'}>({movement.quantityChange > 0 ? '+' : ''}{movement.quantityChange})</span></p>
      <p className="user-text mt-1 text-slate-700" dir="auto">{movement.reason}</p>
      {movement.note && <p className="user-text mt-1 text-xs text-slate-500" dir="auto">{movement.note}</p>}
      <p className="mt-1 text-xs text-slate-500">{movement.createdBy ? `${movement.createdBy.fullName}${movement.createdBy.username ? ` (${movement.createdBy.username})` : ''}` : 'System / النظام'}</p>
      {sourceOrder && <Link className="mt-1 inline-block text-xs font-semibold text-brand-700 hover:underline" to={`/sales-orders/${sourceOrder.id}`}>Sales order {sourceOrder.orderNumber} / طلب البيع {sourceOrder.orderNumber}</Link>}
      {receipt && <div className="mt-1 text-xs"><p className="text-slate-500">{receipt.supplierName ?? 'No supplier / بدون مورّد'}{receipt.referenceNumber ? ` · ${receipt.referenceNumber}` : ''} · {formatBusinessDate(receipt.receivedOn)}</p><Link className="inline-block font-semibold text-brand-700 hover:underline" to={`/inventory/receiving/${receipt.receivingId}`}>View receiving / عرض مستند الإدخال</Link></div>}
    </article>;})}</div>
  : <p className="text-sm text-slate-500">{emptyLabel}</p>;
