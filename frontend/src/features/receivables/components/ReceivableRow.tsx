import { HeldFunds } from '../../treasury/NativeBalances';
import {
  FollowUpButton,
  FollowUpChip,
  FollowUpSection,
  scoreLabel,
} from '../../collections/FollowUp';
import React from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';
import {
  LedgerActionItem,
  LedgerRowActions,
} from '../../financial-ledger/components/LedgerRowActions';
import { ReceivableItem } from '../types/receivables.types';
import {
  formatDaysAgo,
  getReceivableTierStyle,
  isFullyPaid,
  receivablePaidStyle,
} from '../utils/receivables-tier';
import { BillsPaidMeter } from './BillsPaidMeter';
import { ReceivableExpandedPanel } from './ReceivableExpandedPanel';
import { StandingChip } from './StandingChip';
import { BranchBadge, useShowBranchColumn } from '../../branches/scope/branch-ui';

export const RECEIVABLE_COLUMN_COUNT = 7;

interface ReceivableRowProps {
  item: ReceivableItem;
  isExpanded: boolean;
  onToggle: (customerId: string) => void;
  canMutate: boolean;
  onRecordPayment: (item: ReceivableItem) => void;
  openMenuKey: string | null;
  onOpenMenuChange: (menuKey: string | null) => void;
}

export const ReceivableRow: React.FC<ReceivableRowProps> = ({
  item,
  isExpanded,
  onToggle,
  canMutate,
  onRecordPayment,
  openMenuKey,
  onOpenMenuChange,
}) => {
  const showBranch = useShowBranchColumn();
  const fullyPaid = isFullyPaid(item);
  const style = fullyPaid ? receivablePaidStyle : getReceivableTierStyle(item.tier);
  const panelId = `receivable-panel-${item.customer.id}`;
  const hasOverdue = item.overdueItemCount > 0;
  const actions: LedgerActionItem[] = [
    { label: 'View details', onClick: () => onToggle(item.customer.id), tone: 'view' },
    ...(canMutate && item.outstanding !== '0.00'
      ? [{ label: 'Record payment', onClick: () => onRecordPayment(item), tone: 'pay' as const }]
      : []),
  ];

  return (
    <>
      <tr
        className={`transition-colors ${style.rowClass} ${style.rowHoverClass} ${style.rowAccentClass}`}
      >
        <td className="py-3 pl-2 pr-3 align-middle">
          <div className="flex min-w-0 items-center gap-1">
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-controls={panelId}
              onClick={() => onToggle(item.customer.id)}
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${style.secondaryTextClass} hover:bg-white/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30`}
            >
              {isExpanded ? (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              )}
              <span className="sr-only">
                {isExpanded ? 'Hide details for' : 'Show details for'} {item.customer.name}
              </span>
            </button>
            <div className="min-w-0">
              <Link
                to={`/customers/${item.customer.id}`}
                dir="auto"
                className={`user-text font-medium ${style.primaryTextClass} hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30`}
              >
                {item.customer.name}
              </Link>
              <p className={`text-xs ${style.mutedTextClass}`}>
                {item.customer.phone}
                {!item.customer.isActive && ' · inactive'}
              </p>
              {/* Below xl the Branch column is hidden, so the badge sits under the name. */}
              {showBranch && (
                <span className="mt-1 block xl:hidden">
                  <BranchBadge branchId={item.branchId} />
                </span>
              )}
            </div>
          </div>
        </td>

        {showBranch && (
          <td className="hidden px-3 py-3 align-middle xl:table-cell">
            <BranchBadge branchId={item.branchId} />
          </td>
        )}

        <td className="px-3 py-3 align-middle">
          <StandingChip tier={item.tier} reason={item.tierReason} fullyPaid={fullyPaid} />
        </td>

        <td
          className={`px-3 py-3 text-right align-middle tabular-nums font-medium ${style.amountTextClass}`}
        >
          {formatMoney(item.outstanding)}
          <HeldFunds advance={item.advanceHeld} credit={item.storeCreditHeld} />
        </td>

        <td
          className={`px-3 py-3 text-right align-middle tabular-nums ${hasOverdue ? 'font-medium text-red-800' : style.mutedTextClass}`}
        >
          {hasOverdue ? formatMoney(item.overdueAmount) : '—'}
        </td>

        <td className="px-3 py-3 align-middle">
          {fullyPaid ? (
            <span className="text-xs text-slate-400">Nothing to follow up</span>
          ) : (
            <>
              <FollowUpChip label={item.followUpLabel} />
              {item.followUpReason && (
                <p className="mt-1 text-xs text-slate-500">{item.followUpReason}</p>
              )}
              {/* Below xl the Promise column is hidden, so its score sits under the chip. */}
              <p className="mt-1 text-xs text-slate-500 xl:hidden">
                {scoreLabel(item.promiseScore)}
              </p>
            </>
          )}
        </td>
        <td className="hidden whitespace-nowrap px-3 py-3 align-middle text-xs xl:table-cell">
          {scoreLabel(item.promiseScore)}
        </td>

        <td className="w-px py-3 pl-2 pr-3 align-middle">
          <div className="flex items-center justify-end gap-1">
            {!fullyPaid && (
              <FollowUpButton
                compact
                customer={{ ...item.customer, branchId: item.branchId }}
                overdueAmount={item.overdueAmount}
                nextDueAmount={item.nextDueAmount}
                outstanding={item.outstanding}
              />
            )}
            <LedgerRowActions
              menuKey={`receivable-${item.customer.id}`}
              openMenuKey={openMenuKey}
              actions={actions}
              onOpenChange={onOpenMenuChange}
            />
          </div>
        </td>
      </tr>

      {isExpanded && (
        <tr id={panelId} className="bg-slate-50/70">
          <td
            colSpan={RECEIVABLE_COLUMN_COUNT + (showBranch ? 1 : 0)}
            className="border-l-2 border-l-slate-200 px-6 py-4"
          >
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.15 }}
            >
              <dl className="mb-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-slate-500">Bills paid</dt>
                  <dd>
                    <BillsPaidMeter
                      billsPaid={item.billsPaid}
                      billsTotal={item.billsTotal}
                      paidRatioPercent={item.paidRatioPercent}
                    />
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Last payment</dt>
                  <dd className="text-slate-800">
                    {item.lastPaymentDate ? (
                      <>
                        {formatBusinessDate(item.lastPaymentDate)}{' '}
                        <span className="text-xs text-slate-500">
                          {formatDaysAgo(item.daysSinceLastPayment)}
                        </span>
                      </>
                    ) : item.billsTotal > 0 ? (
                      <span className="text-red-800">Never</span>
                    ) : (
                      '—'
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Next due</dt>
                  <dd className="text-slate-800">
                    {item.nextDueDate ? formatBusinessDate(item.nextDueDate) : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Payments</dt>
                  <dd className="tabular-nums text-slate-800">{item.paymentCount}</dd>
                </div>
              </dl>
              <FollowUpSection customer={{ ...item.customer, branchId: item.branchId }} />
              <ReceivableExpandedPanel
                customerId={item.customer.id}
                customerName={item.customer.name}
              />
            </motion.div>
          </td>
        </tr>
      )}
    </>
  );
};
