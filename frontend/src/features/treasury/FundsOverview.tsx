import { useId, useState } from 'react';
import {
  Banknote,
  Building2,
  ChevronDown,
  ChevronRight,
  Landmark,
  WalletCards,
} from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { treasuryDate } from './treasury-format';
import { Money } from './TreasuryUI';
import type { CashBox, Currency, UnclosedDay, UncountedBox } from './types';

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
                <Icon className="h-5 w-5 shrink-0 text-brand-600" aria-hidden="true" />
                {groupLabels[group].title}
              </span>
              <ChevronRight
                className="h-5 w-5 shrink-0 text-slate-400 group-hover:text-brand-600"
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

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

/**
 * Admin: past days nobody closed, as one short line. Clicking it lists one row per
 * box with "Close all"; a row opens to its days, oldest first. A box that was never
 * counted has no days to close, only its first count.
 */
export function UnclosedDaysPanel({
  rows,
  uncounted = [],
  canWrite,
  onClose,
  onCloseAll,
  onCount,
}: {
  rows: UnclosedDay[];
  uncounted?: UncountedBox[];
  canWrite: boolean;
  onClose: (row: UnclosedDay) => void;
  onCloseAll: (boxId: string, through: string, count: number) => void;
  onCount: (boxId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [openBox, setOpenBox] = useState<string>();
  const listId = useId();
  if (!rows.length && !uncounted.length) return null;
  const groups = groupUnclosed(rows);
  const summary = [
    rows.length &&
      `${plural(rows.length, 'past day')} not closed in ${groups.length} ${groups.length === 1 ? 'box' : 'boxes'}`,
    uncounted.length && `${uncounted.length} ${uncounted.length === 1 ? 'box' : 'boxes'} to count`,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <section
      aria-label="Days not closed / أيام غير مقفلة"
      className="min-w-0 rounded-lg border border-amber-200 bg-amber-50 text-sm text-amber-950"
    >
      <button
        type="button"
        data-testid="unclosed-line"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-4 text-start font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600"
      >
        <span>{summary}</span>
        <ChevronDown
          className={`h-5 w-5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div id={listId} className="rounded-b-lg border-t border-amber-200 bg-white text-slate-900">
          {!canWrite && (
            <p className="px-4 pt-3 text-slate-600">
              Choose one branch to close days. / اختر فرعاً واحداً للإقفال.
            </p>
          )}
          <ul className="divide-y divide-slate-100">
            {uncounted.map((box) => (
              <li
                key={box.boxId}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <BoxName box={box} />
                {canWrite ? (
                  <Button variant="secondary" onClick={() => onCount(box.boxId)}>
                    Count this box first / عُدّ الصندوق أولاً
                  </Button>
                ) : (
                  <span className="text-slate-600">Count this box first / عُدّ الصندوق أولاً</span>
                )}
              </li>
            ))}
            {groups.map((group) => {
              const expanded = openBox === group.boxId;
              return (
                <li key={group.boxId} className="px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() => setOpenBox(expanded ? undefined : group.boxId)}
                      className="flex min-h-11 min-w-0 flex-1 basis-56 items-center gap-2 rounded text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600"
                    >
                      <ChevronRight
                        className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-90' : ''}`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <BoxName box={group} />
                        <span className="block text-xs text-slate-600">
                          {plural(group.days.length, 'day')} · oldest{' '}
                          <bdi>{treasuryDate(group.days[0].businessDate)}</bdi>
                        </span>
                      </span>
                    </button>
                    {canWrite && (
                      <Button
                        variant="secondary"
                        onClick={() =>
                          onCloseAll(
                            group.boxId,
                            group.days.at(-1)!.businessDate,
                            group.days.length
                          )
                        }
                      >
                        Close all / إقفال الكل
                      </Button>
                    )}
                  </div>
                  {expanded && (
                    <ul className="mt-2 divide-y divide-slate-100 rounded-lg bg-slate-50 px-3">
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
                                Should hold / المتوقع{' '}
                                <Money value={day.expectedBalance} currency={day.currency} />
                              </p>
                            )}
                            {!!day.belowZeroDays?.length && (
                              <p className="text-xs text-slate-600">
                                Includes {day.belowZeroDays.map(treasuryDate).join(', ')} (below
                                zero) / يشمل أياماً تحت الصفر
                              </p>
                            )}
                          </div>
                          {canWrite &&
                            (day.closableNow === false ? (
                              <span className="text-xs text-slate-500">
                                Close the earlier day first / أقفل اليوم الأقدم أولاً
                              </span>
                            ) : (
                              <Button onClick={() => onClose(day)}>
                                Close this day / إقفال اليوم
                              </Button>
                            ))}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

function BoxName({
  box,
}: {
  box: { branchName: string; boxName: string; ownerName: string | null };
}) {
  return (
    <span className="block min-w-0 break-words font-semibold">
      <bdi dir="auto">{box.branchName}</bdi> · <bdi dir="auto">{box.boxName}</bdi>
      {box.ownerName && !box.boxName.includes(box.ownerName) && (
        <>
          {' '}
          · <bdi dir="auto">{box.ownerName}</bdi>
        </>
      )}
    </span>
  );
}
