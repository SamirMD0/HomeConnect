import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { businessDateStartInstant, todayInBusinessTimezone } from '../../financial/domain/business-date';
import { conversionRate, rateMoment } from './new-sale-rate';

const now = new Date('2026-12-17T10:30:00Z');
const today = todayInBusinessTimezone(undefined, now);

/** A stand-in for the exchange_rates table: the queries new-sale-rate makes. */
function rates(rows: { rate: string; effectiveFrom: string }[]) {
  const table = rows.map((row) => ({ rate: new Prisma.Decimal(row.rate), effectiveFrom: new Date(row.effectiveFrom), createdAt: new Date(row.effectiveFrom) }));
  const within = (where: { effectiveFrom: { lte?: Date; gt?: Date } }) => table.filter((row) =>
    (!where.effectiveFrom.lte || row.effectiveFrom <= where.effectiveFrom.lte) && (!where.effectiveFrom.gt || row.effectiveFrom > where.effectiveFrom.gt));
  return {
    exchangeRate: {
      findFirst: vi.fn(async ({ where }) => within(where).sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0] ?? null),
      findMany: vi.fn(async ({ where }) => within(where)),
    },
  } as unknown as Prisma.TransactionClient;
}

describe('M10 New sale rate rule', () => {
  it('uses now for today and the end of the day for a past order date', () => {
    expect(rateMoment(today, now)).toBe(now);
    expect(rateMoment('2026-12-10', now).getTime()).toBe(businessDateStartInstant('2026-12-11').getTime() - 1);
  });

  // The rate changes at 09:00Z today: the screen showed the old rate before, the new one after.
  const table = rates([
    { rate: '89000', effectiveFrom: '2026-12-01T00:00:00Z' },
    { rate: '89500', effectiveFrom: '2026-12-17T09:00:00Z' },
    { rate: '90000', effectiveFrom: '2026-12-17T12:00:00Z' },
  ]);

  it('converts today at the latest rate in force now, like the screens', async () => {
    expect(await conversionRate(today, undefined, table, now)).toBe('89500.000000');
  });

  it('takes the rate the screen used when it was in force that day (a sale queued before a change)', async () => {
    expect(await conversionRate(today, '89000', table, now)).toBe('89000.000000');
    expect(await conversionRate(today, '89500.000000', table, now)).toBe('89500.000000');
  });

  it('refuses a rate never in force that day, or one not in force yet', async () => {
    await expect(conversionRate(today, '91000', table, now)).rejects.toThrow(/was not in force/);
    await expect(conversionRate(today, '90000', table, now)).rejects.toThrow(/was not in force/);
  });

  it('converts a past day at the rate in force by its end', async () => {
    expect(await conversionRate('2026-12-16', undefined, table, now)).toBe('89000.000000');
    expect(await conversionRate('2026-12-16', undefined, rates([]), now)).toBeNull();
  });
});
