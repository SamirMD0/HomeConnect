import { Banknote, Building2, ChevronRight, Landmark, WalletCards } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { treasuryDate } from './treasury-format';
import { Money } from './TreasuryUI';
import type { CashBox, Currency, UnclosedDay } from './types';

/**
 * 2.10.2 Funds page: pick a branch, see its Cash / Wallet (cheques) / Bank tiles
 * with their balances, open one to see its boxes and their movements.
 * Cash holds the branch cash boxes and the staff custody boxes (cash taken by
 * staff stays in their custody until they hand it over).
 */
export type FundsGroup = 'cash' | 'wallet' | 'bank';
export const FUNDS_GROUPS: FundsGroup[] = ['cash', 'wallet', 'bank'];
export const groupLabels: Record<FundsGroup, { title: string; help: string }> = {
  cash: {
    title: 'Cash / النقد',
    help: 'Branch cash and cash staff hold / نقد الفرع وعهدة الموظفين',
  },
  wallet: {
    title: 'Wallet (cheques) / محفظة الشيكات',
    help: 'Customer cheques not deposited yet / شيكات لم تودع بعد',
  },
  bank: {
    title: 'Bank / المصرف',
    help: 'Card, transfer and deposited cheques / بطاقات وتحويلات وشيكات مودعة',
  },
};
const groupIcons = { cash: Banknote, wallet: WalletCards, bank: Landmark };

export function groupOf(box: Pick<CashBox, 'kind'>): FundsGroup {
  return box.kind === 'BANK' ? 'bank' : box.kind === 'CHEQUE_WALLET' ? 'wallet' : 'cash';
}

/** Branches that have boxes this user can see, in name order. */
export function branchesOf(boxes: CashBox[]) {
  const seen = new Map<string, { id: string; name: string }>();
  for (const box of boxes)
    if (!seen.has(box.branchId))
      seen.set(box.branchId, { id: box.branchId, name: box.branch?.name ?? '' });
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Exact decimal sum (two places) without floating point. */
export function addMoney(values: string[]): string {
  let cents = 0n;
  for (const value of values) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?/.exec(value.trim());
    if (!match) continue;
    const amount = BigInt(match[2]!) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
    cents += match[1] ? -amount : amount;
  }
  const sign = cents < 0n ? '-' : '';
  const abs = cents < 0n ? -cents : cents;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/** One tile's totals: per currency, over its active boxes. */
export function groupTotals(boxes: CashBox[]) {
  const totals: Partial<Record<Currency, string>> = {};
  for (const currency of ['USD', 'LBP'] as const) {
    const rows = boxes.filter((box) => box.currency === currency && box.isActive);
    if (rows.length) totals[currency] = addMoney(rows.map((box) => box.balance));
  }
  return totals;
}

export function BranchPicker({
  branches,
  value,
  onChange,
}: {
  branches: Array<{ id: string; name: string }>;
  value: string;
  onChange: (id: string) => void;
}) {
  if (branches.length < 2) return null;
  return (
    <div role="radiogroup" aria-label="Branch / الفرع" className="flex flex-wrap gap-2">
      {branches.map((branch) => (
        <button
          key={branch.id}
          type="button"
          role="radio"
          aria-checked={value === branch.id}
          onClick={() => onChange(branch.id)}
          className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold ${
            value === branch.id
              ? 'border-brand-600 bg-brand-600 text-white'
              : 'border-slate-200 bg-white text-slate-700 hover:border-brand-300'
          }`}
        >
          <Building2 className="h-4 w-4" aria-hidden="true" />
          <bdi dir="auto">{branch.name}</bdi>
        </button>
      ))}
    </div>
  );
}

export function FundsTiles({
  boxes,
  onOpen,
}: {
  boxes: CashBox[];
  onOpen: (group: FundsGroup) => void;
}) {
  return (
    <div className="grid min-w-0 gap-4 md:grid-cols-3">
      {FUNDS_GROUPS.map((group) => {
        const rows = boxes.filter((box) => groupOf(box) === group);
        const totals = groupTotals(rows);
        const Icon = groupIcons[group];
        return (
          <button
            key={group}
            type="button"
            data-testid={`funds-tile-${group}`}
            onClick={() => onOpen(group)}
            className="group min-w-0 rounded-xl border border-slate-200 bg-white p-5 text-start shadow-sm transition hover:border-brand-300 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-base font-semibold text-slate-900">
                <Icon className="h-5 w-5 text-brand-600" aria-hidden="true" />
                {groupLabels[group].title}
              </span>
              <ChevronRight
                className="h-5 w-5 text-slate-400 group-hover:text-brand-600"
                aria-hidden="true"
              />
            </span>
            <span className="mt-1 block text-xs text-slate-600">{groupLabels[group].help}</span>
            <span className="mt-4 block space-y-1 text-xl">
              {!rows.length ? (
                <span className="block text-sm text-slate-500">No box yet / لا يوجد صندوق</span>
              ) : (
                (['USD', 'LBP'] as const)
                  .filter((currency) => totals[currency] !== undefined)
                  .map((currency) => (
                    <span key={currency} className="block">
                      <Money value={totals[currency]!} currency={currency} />
                    </span>
                  ))
              )}
            </span>
            <span className="mt-3 block text-xs text-slate-500">
              {rows.length} {rows.length === 1 ? 'box' : 'boxes'} / صندوق
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Unclosed days grouped per branch and box, oldest first. */
export function groupUnclosed(rows: UnclosedDay[]) {
  const boxes = new Map<
    string,
    {
      boxId: string;
      boxName: string;
      branchName: string;
      ownerName: string | null;
      currency?: Currency;
      days: UnclosedDay[];
    }
  >();
  for (const row of rows) {
    const entry = boxes.get(row.boxId) ?? {
      boxId: row.boxId,
      boxName: row.boxName,
      branchName: row.branchName ?? '',
      ownerName: row.ownerName ?? null,
      currency: row.currency,
      days: [],
    };
    entry.days.push(row);
    boxes.set(row.boxId, entry);
  }
  for (const entry of boxes.values())
    entry.days.sort((a, b) => a.businessDate.localeCompare(b.businessDate));
  return [...boxes.values()].sort(
    (a, b) => a.branchName.localeCompare(b.branchName) || a.boxName.localeCompare(b.boxName)
  );
}

/**
 * Admin: the past days nobody closed, per branch and box, with why each matters
 * and one action each. Days close oldest first; "Close all" closes every listed
 * day of a box with the cash counted as expected.
 */
export function UnclosedDaysPanel({
  rows,
  canWrite,
  onClose,
  onCloseAll,
}: {
  rows: UnclosedDay[];
  canWrite: boolean;
  onClose: (row: UnclosedDay) => void;
  onCloseAll: (boxId: string, through: string, count: number) => void;
}) {
  if (!rows.length) return null;
  const groups = groupUnclosed(rows);
  return (
    <section
      aria-labelledby="unclosed-days-title"
      className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:p-5"
    >
      <h2 id="unclosed-days-title" className="text-base font-semibold">
        {rows.length} past {rows.length === 1 ? 'day is' : 'days are'} not closed / أيام سابقة غير
        مقفلة
      </h2>
      <p className="mt-1 max-w-3xl text-amber-900">
        Money moved in these boxes on these days and nobody counted them. Closing a day means the
        cash in the box matched what the app expected; the day is then locked. Close the oldest day
        first. / تحرك مال في هذه الصناديق ولم يُعدّ. الإقفال يعني أن النقد طابق المتوقع.
      </p>
      {!canWrite && (
        <p className="mt-2 font-semibold">
          Choose one branch at the top to close days. / اختر فرعاً واحداً للإقفال.
        </p>
      )}
      <div className="mt-4 space-y-4">
        {groups.map((group) => {
          const last = group.days.at(-1)!;
          return (
            <div
              key={group.boxId}
              className="rounded-lg border border-amber-200 bg-white p-3 text-slate-900"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">
                  <bdi dir="auto">{group.branchName}</bdi> · <bdi dir="auto">{group.boxName}</bdi>
                  {group.ownerName && (
                    <span className="font-normal text-slate-600">
                      {' '}
                      · held by <bdi dir="auto">{group.ownerName}</bdi>
                    </span>
                  )}
                </p>
                {canWrite && group.days.length > 1 && (
                  <Button
                    variant="secondary"
                    onClick={() => onCloseAll(group.boxId, last.businessDate, group.days.length)}
                  >
                    Close all {group.days.length} days (cash matched) / إقفال الكل
                  </Button>
                )}
              </div>
              <ul className="mt-2 divide-y divide-slate-100">
                {group.days.map((day) => (
                  <li
                    key={day.businessDate}
                    className="flex flex-wrap items-center justify-between gap-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="font-medium">
                        <bdi>{treasuryDate(day.businessDate)}</bdi>
                      </p>
                      {day.expectedBalance !== undefined && day.currency && (
                        <p className="text-xs text-slate-600">
                          Should hold / يجب أن يحتوي{' '}
                          <Money value={day.expectedBalance} currency={day.currency} />
                          {' · '}in / دخل{' '}
                          <Money value={day.moneyIn ?? '0'} currency={day.currency} />
                          {' · '}out / خرج{' '}
                          <Money value={day.moneyOut ?? '0'} currency={day.currency} />
                        </p>
                      )}
                    </div>
                    {canWrite &&
                      (day.closableNow === false ? (
                        <span className="text-xs text-slate-500">
                          Close the earlier day first / أقفل اليوم الأقدم أولاً
                        </span>
                      ) : (
                        <Button onClick={() => onClose(day)}>Close this day / إقفال اليوم</Button>
                      ))}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}
