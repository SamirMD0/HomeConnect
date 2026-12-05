import { describe, expect, it } from 'vitest';
import { collectionMonthQuery, currentBusinessMonth, isCollectionReport, monthLabel, shiftReportMonth } from '../../../../shared/report-month';

describe('collection report months', () => {
  it('includes Collections Follow-up and leaves unrelated reports on their presets', () => {
    expect(isCollectionReport('collections-follow-up')).toBe(true);
    expect(isCollectionReport('customers-paid')).toBe(true);
    expect(isCollectionReport('suppliers-paid')).toBe(false);
  });
  it('uses the business timezone at a UTC month boundary', () => {
    expect(currentBusinessMonth(new Date('2026-11-30T22:30:00Z'))).toBe('2026-12');
  });
  it('sends complete calendar months using custom periods', () => {
    expect(collectionMonthQuery('2024-02')).toEqual({ period: 'custom', from: '2024-02-01', to: '2024-02-29' });
    expect(collectionMonthQuery('2026-02').to).toBe('2026-02-28');
    expect(collectionMonthQuery('2026-12').to).toBe('2026-12-31');
    expect(monthLabel('2026-03')).toBe('March 2026');
  });
  it('crosses years and prevents advancing beyond the current month', () => {
    expect(shiftReportMonth('2026-01', -1, '2026-12')).toBe('2025-12');
    expect(shiftReportMonth('2026-11', 1, '2026-12')).toBe('2026-12');
    expect(shiftReportMonth('2026-12', 1, '2026-12')).toBe('2026-12');
  });
});
