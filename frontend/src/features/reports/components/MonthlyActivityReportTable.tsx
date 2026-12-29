import React from 'react';
import { MonthlyFinancialActivityData, MonthlyFinancialActivityItem } from '../types/monthly-reports.types';
import { formatBusinessDate, formatMoney } from '../../customer-financial/utils/financial-format';

export const MonthlyActivityReportTable: React.FC<{ report: MonthlyFinancialActivityData }> = ({
  report,
}) => (
  <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-100 text-start text-xs font-semibold text-slate-700">
          <tr>
            <th className="px-4 py-3 text-start">Date<span lang="ar" className="block font-normal"><bdi dir="rtl">التاريخ</bdi></span></th>
            <th className="px-4 py-3 text-start">Customer<span lang="ar" className="block font-normal"><bdi dir="rtl">العميل</bdi></span></th>
            <th className="px-4 py-3 text-start">Phone<span lang="ar" className="block font-normal"><bdi dir="rtl">الهاتف</bdi></span></th>
            <th className="px-4 py-3 text-start">Type<span lang="ar" className="block font-normal"><bdi dir="rtl">النوع</bdi></span></th>
            <th className="px-4 py-3 text-start">Description<span lang="ar" className="block font-normal"><bdi dir="rtl">الوصف</bdi></span></th>
            <th className="px-4 py-3 text-end">Amount<span lang="ar" className="block font-normal"><bdi dir="rtl">المبلغ</bdi></span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {report.items.map((item) => (
            <ActivityRow key={`${item.type}-${item.id}`} item={item} />
          ))}
        </tbody>
        <tfoot className="bg-slate-50 font-semibold text-slate-900">
          <tr>
            <td className="px-4 py-3" colSpan={3}>
              Customers affected: {report.summary.customerCountAffected}
            </td>
            <td className="px-4 py-3" colSpan={2}>
              Net financial change
            </td>
            <td className="px-4 py-3 text-right">{formatMoney(report.summary.netFinancialChange)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  </div>
);

const typeArabic: Record<MonthlyFinancialActivityItem['type'], string> = {
  SALES_RETURN: 'مرتجع', DEBT_CREATED: 'دين جديد', INSTALLMENT_PLAN_CREATED: 'خطة تقسيط',
  PAYMENT_RECEIVED: 'دفعة', ADVANCE_RECEIVED: 'دفعة مقدمة', ADVANCE_APPLIED: 'استعمال دفعة مقدمة',
};

const typeLabels: Record<MonthlyFinancialActivityItem['type'], string> = {
  SALES_RETURN: 'Sales return',
  DEBT_CREATED: 'Debt created',
  INSTALLMENT_PLAN_CREATED: 'Plan created',
  PAYMENT_RECEIVED: 'Payment received',
  ADVANCE_RECEIVED: 'Advance received',
  ADVANCE_APPLIED: 'Advance used',
};

const ActivityRow: React.FC<{ item: MonthlyFinancialActivityItem }> = ({ item }) => (
  <tr>
    <td className="px-4 py-3 whitespace-nowrap text-slate-600">{formatBusinessDate(item.date)}</td>
    <td className="user-text px-4 py-3 font-medium text-slate-900" dir="auto">{item.customer?.name ?? 'Walk-in'}</td>
    <td className="px-4 py-3 whitespace-nowrap text-slate-600">{item.customer?.phone ?? '—'}</td>
    <td className="px-4 py-3">
      <span className="inline-flex rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
        {typeLabels[item.type]}
        <span lang="ar" dir="rtl" className="ms-1 font-normal">{typeArabic[item.type]}</span>
      </span>
    </td>
    <td className="user-text px-4 py-3 text-slate-700" dir="auto">{item.description}</td>
    <td className="px-4 py-3 text-right font-medium text-slate-900">{formatMoney(item.amount)}</td>
  </tr>
);
