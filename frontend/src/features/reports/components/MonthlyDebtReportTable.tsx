import React from 'react';
import { ExternalLink } from 'lucide-react';
import { MonthlyDebtReportData, MonthlyDebtReportRow } from '../types/monthly-reports.types';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';

interface MonthlyDebtReportTableProps {
  report: MonthlyDebtReportData;
  onOpenCustomer: (customerId: string) => void;
}

export const MonthlyDebtReportTable: React.FC<MonthlyDebtReportTableProps> = ({
  report,
  onOpenCustomer,
}) => (
  <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-100 text-start text-xs font-semibold text-slate-700">
          <tr>
            <th className="px-4 py-3 text-start">Customer<span lang="ar" className="block font-normal"><bdi dir="rtl">العميل</bdi></span></th>
            <th className="px-4 py-3 text-start">Phone<span lang="ar" className="block font-normal"><bdi dir="rtl">الهاتف</bdi></span></th>
            <th className="px-4 py-3 text-end">Single Debts<span lang="ar" className="block font-normal"><bdi dir="rtl">الديون</bdi></span></th>
            <th className="px-4 py-3 text-end">Installment Plans<span lang="ar" className="block font-normal"><bdi dir="rtl">خطط التقسيط</bdi></span></th>
            <th className="px-4 py-3 text-end">Total Outstanding<span lang="ar" className="block font-normal"><bdi dir="rtl">إجمالي غير المسدد</bdi></span></th>
            <th className="px-4 py-3 text-end">Due by Cutoff<span lang="ar" className="block font-normal"><bdi dir="rtl">المستحق حتى التاريخ</bdi></span></th>
            <th className="px-4 py-3 text-end">Overdue<span lang="ar" className="block font-normal"><bdi dir="rtl">المتأخر</bdi></span></th>
            <th className="px-4 py-3 text-start">Active Obligations<span lang="ar" className="block font-normal"><bdi dir="rtl">الالتزامات المفتوحة</bdi></span></th>
            <th className="px-4 py-3 text-start">Last Payment<span lang="ar" className="block font-normal"><bdi dir="rtl">آخر دفعة</bdi></span></th>
            <th className="px-4 py-3 text-end print:hidden">Action<span lang="ar" className="block font-normal"><bdi dir="rtl">إجراء</bdi></span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {report.rows.map((row) => (
            <MonthlyDebtReportRowView key={row.customer.id} row={row} onOpenCustomer={onOpenCustomer} />
          ))}
        </tbody>
        <tfoot className="bg-slate-50 font-semibold text-slate-900">
          <tr>
            <td className="px-4 py-3" colSpan={2}>
              Total customers: {report.summary.customerCount}
              <span lang="ar" className="block font-normal"><bdi dir="rtl">عدد العملاء</bdi></span>
            </td>
            <td className="px-4 py-3 text-right">{formatMoney(report.summary.singleDebtOutstandingTotal)}</td>
            <td className="px-4 py-3 text-right">
              {formatMoney(report.summary.installmentPlanOutstandingTotal)}
            </td>
            <td className="px-4 py-3 text-right">{formatMoney(report.summary.totalOutstanding)}</td>
            <td className="px-4 py-3 text-right">{formatMoney(report.summary.totalAmountDueByCutoff)}</td>
            <td className="px-4 py-3 text-right">{formatMoney(report.summary.totalOverdueAtCutoff)}</td>
            <td className="px-4 py-3" colSpan={3}>
              Payments received: {formatMoney(report.summary.totalPaymentsReceivedDuringMonth)}
              <span lang="ar" className="block font-normal"><bdi dir="rtl">الدفعات المستلمة</bdi></span>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  </div>
);

const MonthlyDebtReportRowView: React.FC<{
  row: MonthlyDebtReportRow;
  onOpenCustomer: (customerId: string) => void;
}> = ({ row, onOpenCustomer }) => (
  <tr className="align-top">
    <td className="user-text min-w-48 px-4 py-3 font-medium text-slate-900" dir="auto">{row.customer.name}</td>
    <td className="px-4 py-3 whitespace-nowrap text-slate-600">{row.customer.phone}</td>
    <td className="px-4 py-3 text-right text-slate-700">{formatMoney(row.singleDebtOutstanding)}</td>
    <td className="px-4 py-3 text-right text-slate-700">{formatMoney(row.installmentPlanOutstanding)}</td>
    <td className="px-4 py-3 text-right font-semibold text-slate-900">{formatMoney(row.totalOutstanding)}</td>
    <td className="px-4 py-3 text-right text-slate-700">{formatMoney(row.amountDueByCutoff)}</td>
    <td className="px-4 py-3 text-right font-medium text-amber-700">
      {formatMoney(row.overdueAmountAtCutoff)}
    </td>
    <td className="whitespace-nowrap px-4 py-3 text-slate-600 print:whitespace-normal">
      {row.activeDebtCount} debt{row.activeDebtCount === 1 ? '' : 's'} · {row.activePlanCount} plan
      {row.activePlanCount === 1 ? '' : 's'}
      <span lang="ar" className="block text-xs"><bdi dir="rtl">ديون {row.activeDebtCount} · خطط {row.activePlanCount}</bdi></span>
    </td>
    <td className="px-4 py-3 whitespace-nowrap text-slate-600">
      {formatBusinessDate(row.lastPaymentDate)}
      {row.nextDueDateAfterCutoff && (
        <span className="block text-xs text-slate-500">Next / التالي {formatBusinessDate(row.nextDueDateAfterCutoff)}</span>
      )}
    </td>
    <td className="px-4 py-3 text-right print:hidden">
      <button
        type="button"
        onClick={() => onOpenCustomer(row.customer.id)}
        className="inline-flex items-center justify-center gap-2 rounded-md border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        <ExternalLink className="h-4 w-4" />
        Open / فتح
      </button>
    </td>
  </tr>
);
