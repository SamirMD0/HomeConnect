import { NativeBalances } from '../../treasury/NativeBalances';
import React from 'react';
import { CreditCard, HandCoins, Landmark, ReceiptText } from 'lucide-react';
import { formatMoney } from '../../customer-financial/utils/financial-format';
import { SupplierSummary } from '../types/supplier.types';

/**
 * Accounts-payable summary in ERP terms (QuickBooks, Zoho, Odoo): what we still
 * owe first, then what was billed, paid and credited.
 */
export const SupplierSummaryCards: React.FC<{
  summary: SupplierSummary;
  /** A register of one type shows only the total that type adds up to. */
  register?: 'bills' | 'payments' | 'all';
  /** The server counts removed entries in the paid and credited totals. */
  includeRemoved?: boolean;
}> = ({ summary, register = 'all', includeRemoved }) => {
  const inOurFavour = summary.balance.startsWith('-');
  const basis = summary.basis === 'filtered' ? 'Current filters' : 'Lifetime';
  const paidBasis = includeRemoved ? `${basis}, removed entries included` : basis;
  const all = [
    {
      label: inOurFavour ? 'Credit in our favour' : 'Balance payable',
      value: summary.balance.replace(/^-/, ''),
      detail:
        summary.basis === 'filtered'
          ? 'Net of the entries matching the filters'
          : inOurFavour
            ? 'The supplier owes us this amount'
            : 'What we still owe this supplier',
      icon: Landmark,
      strong: true,
    },
    {
      label: 'Total billed',
      value: summary.totalOwed,
      detail: basis,
      icon: ReceiptText,
      strong: false,
    },
    {
      label: 'Payments made',
      value: summary.totalPaid,
      detail: paidBasis,
      icon: CreditCard,
      strong: false,
    },
    {
      label: 'Credits received',
      value: summary.totalCredit,
      detail: paidBasis,
      icon: HandCoins,
      strong: false,
    },
  ];

  const cards =
    register === 'all' ? all : all.filter((card) => card.label === (register === 'bills' ? 'Total billed' : 'Payments made'));

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map((card) => (
        <div
          key={card.label}
          className={`rounded-lg border bg-white p-4 shadow-sm ${card.strong ? 'border-brand-200' : 'border-slate-200'}`}
        >
          <div className="flex justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-500">{card.label}</p>
              <p
                className={`mt-2 font-bold tabular-nums ${card.strong ? 'text-2xl' : 'text-xl'} ${card.strong && !inOurFavour && Number(card.value) > 0 ? 'text-red-700' : 'text-slate-900'}`}
              >
                {formatMoney(card.value)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500">{card.detail}</p>
              {card.strong && (
                <div className="mt-2">
                  <NativeBalances value={summary.balanceByCurrency} />
                  <p className="mt-1 text-[11px] text-slate-500">
                    USD book total / الإجمالي الدفتري بالدولار
                  </p>
                </div>
              )}
            </div>
            <card.icon className="h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" />
          </div>
        </div>
      ))}
    </div>
  );
};
