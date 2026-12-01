import { describe, expect, it } from 'vitest';
import { addDays, monthGrid, monthTitle, parseIso, shiftMonth } from './calendar';

describe('date sheet calendar', () => {
  it('reads only real business dates', () => {
    expect(parseIso('2026-11-30')).toEqual({ year: 2026, month: 11, day: 30 });
    expect(parseIso('2026-02-30')).toBeNull();
    expect(parseIso('30/11/2026')).toBeNull();
    expect(parseIso('')).toBeNull();
  });
  it('adds days across months and years', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('bad', 3)).toBe('bad');
  });
  it('moves between months', () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(monthTitle(2026, 11)).toBe('November 2026');
  });
  it('lays a month out Monday first in whole weeks', () => {
    // 1 Nov 2026 is a Sunday: six blanks before it.
    const weeks = monthGrid(2026, 11);
    expect(weeks[0]).toEqual([null, null, null, null, null, null, '2026-11-01']);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks.flat().filter(Boolean)).toHaveLength(30);
    expect(weeks.at(-1)!.at(0)).toBe('2026-11-30');
  });
});
