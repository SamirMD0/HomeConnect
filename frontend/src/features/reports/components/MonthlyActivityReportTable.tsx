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
            <th scope="colgroup" colSpan={4} className="px-4 pt-3 text-start">
              <span className="flex flex-wrap gap-x-5 gap-y-1">
                <span>Customer / <span lang="ar" className="font-normal"><bdi dir="rtl">العميل</bdi></span></span>
                <span>Description / <span lang="ar" className="font-normal"><bdi dir="rtl">الوصف</bdi></span></span>
              </span>
            </th>
          </tr>
          <tr>
            <th scope="col" className="whitespace-nowrap px-4 pb-3 pt-2 text-start">Date<span lang="ar" className="block font-normal"><bdi dir="rtl">التاريخ</bdi></span></th>
            <th scope="col" className="whitespace-nowrap px-4 pb-3 pt-2 text-start">Phone<span lang="ar" className="block font-normal"><bdi dir="rtl">الهاتف</bdi></span></th>
            <th scope="col" className="whitespace-nowrap px-4 pb-3 pt-2 text-start">Type<span lang="ar" className="block font-normal"><bdi dir="rtl">النوع</bdi></span></th>
            <th scope="col" className="whitespace-nowrap px-4 pb-3 pt-2 text-end">Amount<span lang="ar" className="block font-normal"><bdi dir="rtl">المبلغ</bdi></span></th>
          </tr>
        </thead>
        {report.items.map((item) => (
          <ActivityRow key={`${item.type}-${item.id}`} item={item} />
        ))}
        <tfoot className="bg-slate-50 font-semibold text-slate-900">
          <tr>
            <td className="px-4 py-3" colSpan={2}>
              Customers affected: {report.summary.customerCountAffected}
              <span lang="ar" className="block font-normal"><bdi dir="rtl">عملاء شملتهم الحركة</bdi></span>
            </td>
            <td className="px-4 py-3">
              Net financial change
              <span lang="ar" className="block font-normal"><bdi dir="rtl">صافي التغير المالي</bdi></span>
            </td>
            <td className="px-4 py-3 text-end">{formatMoney(report.summary.netFinancialChange)}</td>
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
  <tbody className="break-inside-avoid">
    {/* The name and what happened on the first line, the figures under it: one record. */}
    <tr className="print:break-after-avoid">
      <td className="px-4 pt-3" colSpan={4}>
        <span className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <span className="user-text font-medium text-slate-900" dir="auto">{item.customer?.name ?? 'Walk-in / زبون عابر'}</span>
          {item.description && <span className="user-text text-xs text-slate-600" dir="auto">{item.description}</span>}
        </span>
      </td>
    </tr>
    <tr>
      <td className="whitespace-nowrap px-4 pb-3 pt-1.5 text-slate-600">{formatBusinessDate(item.date)}</td>
      <td className="whitespace-nowrap px-4 pb-3 pt-1.5 text-slate-600">{item.customer?.phone ?? '—'}</td>
      <td className="px-4 pb-3 pt-1.5">
        <span className="inline-flex whitespace-nowrap rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
          {typeLabels[item.type]}&nbsp;/&nbsp;<span lang="ar" className="font-normal"><bdi dir="rtl">{typeArabic[item.type]}</bdi></span>
        </span>
      </td>
      <td className="whitespace-nowrap px-4 pb-3 pt-1.5 text-end font-medium text-slate-900"><bdi>{formatMoney(item.amount)}</bdi></td>
    </tr>
  </tbody>
);
