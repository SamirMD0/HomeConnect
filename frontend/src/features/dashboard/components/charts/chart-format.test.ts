import { describe, expect, it } from 'vitest';
import { formatAxisDate, formatCompactMoney, formatCount, formatTooltipMoney } from './chart-format';

describe('chart number formats', () => {
  it('shortens money for axes and labels', () => {
    expect(formatCompactMoney(0)).toBe('$0');
    expect(formatCompactMoney(950)).toBe('$950');
    expect(formatCompactMoney(1500)).toBe('$1.5K');
    expect(formatCompactMoney(80000)).toBe('$80K');
    expect(formatCompactMoney(63958)).toBe('$64K');
    expect(formatCompactMoney(2_500_000)).toBe('$2.5M');
    expect(formatCompactMoney(-1200)).toBe('-$1.2K');
  });

  it('shows exact money in tooltips', () => {
    expect(formatTooltipMoney(63958)).toBe('$63,958.00');
    expect(formatTooltipMoney('1234.5')).toBe('$1,234.50');
    expect(formatTooltipMoney(-20)).toBe('-$20.00');
  });

  it('groups counts', () => {
    expect(formatCount(1234)).toBe('1,234');
    expect(formatCount(7)).toBe('7');
  });
});

describe('chart date formats', () => {
  it('shortens day and month buckets', () => {
    expect(formatAxisDate('2026-10-26')).toBe('Oct 26');
    expect(formatAxisDate('2026-01-05')).toBe('Jan 5');
    expect(formatAxisDate('2026-10')).toBe('Oct 2026');
  });

  it('leaves anything else untouched', () => {
    expect(formatAxisDate('Week 3')).toBe('Week 3');
    expect(formatAxisDate('')).toBe('');
  });
});
