import React from 'react';
import { PrepaidPurchase } from '../types/prepaid.types';
import { PrepaidStatusBadge } from './PrepaidStatusBadge';
import { PrepaidMobileCard } from './PrepaidMobileCard';
import { buildPrepaidMenuItems } from './PrepaidRowActions';
import { Table, titleColumn } from '../../../components/ui';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';
import { BranchRowLabel } from '../../branches/scope/branch-ui';

interface PrepaidTableProps {
  items: PrepaidPurchase[];
  canMutate: boolean;
  openMenuKey: string | null;
  onOpenMenuChange: (key: string | null) => void;
  onDeliver: (item: PrepaidPurchase) => void;
  onConvert?: (item: PrepaidPurchase) => void;
  onRevertDelivery: (item: PrepaidPurchase) => void;
  onViewDetails: (item: PrepaidPurchase) => void;
  onEdit: (item: PrepaidPurchase) => void;
  onRecordPayment: (item: PrepaidPurchase) => void;
  onCancel: (item: PrepaidPurchase) => void;
}

/** Negative while we hold the customer's money; muted zero once delivered. */
export const PrepaidAmountOwed: React.FC<{ value: string }> = ({ value }) => {
  const isZero = Number(value) === 0;
  return (
    <span className={`tabular-nums font-semibold ${isZero ? 'text-slate-400' : 'text-red-600'}`}>
      {formatMoney(value)}
    </span>
  );
};

export const PrepaidTable: React.FC<PrepaidTableProps> = ({
  items,
  canMutate,
  openMenuKey,
  onOpenMenuChange,
  onDeliver,
  onConvert,
  onRevertDelivery,
  onViewDetails,
  onEdit,
  onRecordPayment,
  onCancel,
}) => (
  <>
    <div className="space-y-3 md:hidden">
      {items.map((item) => (
        <PrepaidMobileCard
          key={item.id}
          item={item}
          canMutate={canMutate}
          openMenuKey={openMenuKey}
          onOpenMenuChange={onOpenMenuChange}
          onDeliver={onDeliver}
          onConvert={onConvert}
          onRevertDelivery={onRevertDelivery}
          onViewDetails={onViewDetails}
          onEdit={onEdit}
          onRecordPayment={onRecordPayment}
          onCancel={onCancel}
        />
      ))}
    </div>

    <div className="hidden md:block">
      <Table
        framed={false}
        data={items}
        keyExtractor={(item) => item.id}
        rowActionsLabel={(item) => `Actions for ${item.itemName}`}
        rowActions={(item) => buildPrepaidMenuItems({
          item, canMutate, onDeliver, onConvert, onRevertDelivery, onViewDetails, onEdit, onRecordPayment, onCancel,
        })}
        columns={[
          {
            header: 'Customer',
            accessor: (item) => (
              <>
                <p className="user-text font-semibold text-slate-900" dir="auto">{item.customer.name}</p>
                <p className="text-xs text-slate-500"><bdi dir="ltr">{item.customer.phone}</bdi></p>
                <BranchRowLabel branchId={item.branchId} />
              </>
            ),
          },
          titleColumn<PrepaidPurchase>({ header: 'Item', wrap: 'min-w-36', text: (item) => item.itemName, name: (item) => <p className="user-text" dir="auto">{item.itemName}</p> }),
          { header: 'Full price', align: 'end', className: 'hidden xl:table-cell', accessor: (item) => formatMoney(item.fullAmount) },
          { header: 'Paid', align: 'end', accessor: (item) => formatMoney(item.amountPaid) },
          { header: 'We owe', align: 'end', accessor: (item) => <PrepaidAmountOwed value={item.adminDebt} /> },
          { header: 'Remaining', align: 'end', accessor: (item) => (item.status === 'PENDING' ? formatMoney(item.remainingToCollect) : '—') },
          { header: 'Status', accessor: (item) => <PrepaidStatusBadge status={item.status} /> },
          { header: 'Created', className: 'hidden whitespace-nowrap lg:table-cell', accessor: (item) => formatBusinessDate(item.createdAt.slice(0, 10)) },
        ]}
      />
    </div>
  </>
);
