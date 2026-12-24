import React from 'react';
import { Link } from 'react-router-dom';
import { PrepaidPurchase } from '../types/prepaid.types';
import { PrepaidBillHistory } from './PrepaidBillHistory';
import { PrepaidStatusBadge } from './PrepaidStatusBadge';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';
import { businessLabels, englishLabel } from '../../../shared/labels/business-labels';
import { Banknote, Pencil, Undo2 } from 'lucide-react';

interface PrepaidDetailsDialogProps {
  item: PrepaidPurchase;
  canMutate: boolean;
  onEdit: () => void;
  onRecordPayment: () => void;
  /** Undoing a delivery; offered on a delivered record. */
  onRevertDelivery?: () => void;
  onOpenInvoice?: (debtId: string) => void;
}

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-2 last:border-0">
    <dt className="text-sm text-slate-500">{label}</dt>
    <dd className="text-right text-sm font-medium text-slate-900">{children}</dd>
  </div>
);

export const PrepaidDetailsDialog: React.FC<PrepaidDetailsDialogProps> = ({
  item,
  canMutate,
  onEdit,
  onRecordPayment,
  onRevertDelivery,
  onOpenInvoice,
}) => (
  <div>
    <div className="mb-3 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="user-text font-semibold text-slate-900" dir="auto">
          {item.itemName}
        </p>
        <p className="user-text text-sm text-slate-600" dir="auto">
          {item.customer.name} · {item.customer.phone}
        </p>
      </div>
      <PrepaidStatusBadge status={item.status} />
    </div>

    <dl>
      <Row label={englishLabel(businessLabels.prepaid.fullPrice)}>
        <span className="tabular-nums">{formatMoney(item.fullAmount)}</span>
      </Row>
      <Row label={englishLabel(businessLabels.prepaid.paid)}>
        <span className="tabular-nums">{formatMoney(item.amountPaid)}</span>
      </Row>
      <Row label={englishLabel(businessLabels.prepaid.adminDebt)}>
        <span
          className={`tabular-nums ${Number(item.adminDebt) === 0 ? 'text-slate-400' : 'text-red-600'}`}
        >
          {formatMoney(item.adminDebt)}
        </span>
      </Row>
      <Row label={englishLabel(businessLabels.prepaid.remaining)}>
        <span className="tabular-nums">{formatMoney(item.remainingToCollect)}</span>
      </Row>
      <Row label={englishLabel(businessLabels.prepaid.bills)}>
        <span className="tabular-nums">{item.paymentCount ?? 0}</span>
      </Row>
      <Row label={englishLabel(businessLabels.common.created)}>
        {formatBusinessDate(item.createdAt.slice(0, 10))}
        {item.createdBy && (
          <span className="user-text block text-xs font-normal text-slate-500" dir="auto">
            {item.createdBy.name}
          </span>
        )}
      </Row>
      {item.deliveredAt && (
        <Row label={englishLabel(businessLabels.prepaid.deliveredOn)}>
          {formatBusinessDate(item.deliveredAt)}
          {item.deliveredBy && (
            <span className="user-text block text-xs font-normal text-slate-500" dir="auto">
              {item.deliveredBy.name}
            </span>
          )}
        </Row>
      )}
      {item.deliveryNotes && (
        <Row label={englishLabel(businessLabels.prepaid.deliveryNotes)}>
          <span className="user-text-pre block font-normal" dir="auto">
            {item.deliveryNotes}
          </span>
        </Row>
      )}
      {item.notes && (
        <Row label={englishLabel(businessLabels.common.notes)}>
          <span className="user-text-pre block font-normal" dir="auto">
            {item.notes}
          </span>
        </Row>
      )}
    </dl>

    <div className="mt-4">
      <PrepaidBillHistory payments={item.payments ?? []} />
    </div>

    {item.remainderDebtId && onOpenInvoice && (
      <button
        type="button"
        onClick={() => onOpenInvoice(item.remainderDebtId!)}
        className="mt-4 inline-flex rounded-md border border-brand-200 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
      >
        View invoice
      </button>
    )}
    {item.remainderDebtId && !onOpenInvoice && (
      <Link
        to={`/customers/${item.customer.id}?tab=debts&invoice=${item.remainderDebtId}`}
        className="mt-4 inline-flex rounded-md border border-brand-200 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
      >
        View invoice
      </Link>
    )}

    {canMutate && item.status === 'PENDING' && (
      <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-200 pt-4">
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <Pencil className="h-4 w-4" aria-hidden="true" />
          {englishLabel(businessLabels.prepaid.editPurchase)}
        </button>
        {!item.isFullyPaid && (
          <button
            type="button"
            onClick={onRecordPayment}
            className="inline-flex items-center gap-2 rounded-md border border-brand-300 px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"
          >
            <Banknote className="h-4 w-4" aria-hidden="true" />
            {englishLabel(businessLabels.prepaid.recordPayment)}
          </button>
        )}
      </div>
    )}
    {canMutate && item.status === 'DELIVERED' && onRevertDelivery && (
      <div className="mt-5 border-t border-slate-200 pt-4">
        <button
          type="button"
          onClick={onRevertDelivery}
          className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <Undo2 className="h-4 w-4" aria-hidden="true" />
          {englishLabel(businessLabels.prepaid.revertDelivery)}
        </button>
      </div>
    )}
  </div>
);
