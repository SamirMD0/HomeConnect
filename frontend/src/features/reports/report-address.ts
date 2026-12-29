/** A report's dates, branch and page live in its address, so Back and reload keep them. */
import { collectionMonthQuery, currentBusinessMonth } from '../../../../shared/report-month';
import { isStrictBusinessDate } from '../customer-financial/utils/business-date';
import { useListAddress } from '../treasury/extras-page';
import type { MonthlyReviewQuery } from './types/monthly-review.types';

export function useReportAddress(monthly = false) {
  const list = useListAddress();
  const { params, set } = list;
  const chosen = params.get('period');
  const date = (name: string) => {
    const value = params.get(name) ?? '';
    return isStrictBusinessDate(value) ? value : undefined;
  };
  const branchId = params.get('branch') || undefined;
  const custom = { period: 'custom' as const, from: date('from'), to: date('to') };
  const dates: MonthlyReviewQuery = monthly
    ? chosen === 'custom' && custom.from && custom.to ? custom : collectionMonthQuery(currentBusinessMonth())
    : chosen === 'custom' ? custom : { period: chosen === 'lastMonth' ? 'lastMonth' : 'thisMonth' };
  const query: MonthlyReviewQuery = branchId ? { ...dates, branchId } : dates;
  const incomplete = dates.period === 'custom' && (!dates.from || !dates.to);
  const backwards = Boolean(dates.period === 'custom' && dates.from && dates.to && dates.from > dates.to);
  return {
    ...list,
    query,
    incomplete,
    backwards,
    /** Ready to be asked of the server. */
    ready: !incomplete && !backwards,
    branchId,
    setPeriod: (next: MonthlyReviewQuery) => set({ period: next.period, from: next.from ?? '', to: next.to ?? '' }),
    setBranch: (branch: string) => set({ branch }),
  };
}
