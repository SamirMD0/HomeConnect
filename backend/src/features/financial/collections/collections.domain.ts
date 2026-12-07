import { Decimal } from '@prisma/client/runtime/library';
import { isPaymentAllocationVoided } from '../domain/balances';
import { moneyToApiString, sumMoney } from '../domain/money';
import { prismaDateToBusinessDate, todayInBusinessTimezone } from '../domain/business-date';
import { COLLECTIONS_CONFIG as config } from './collections.config';

export const followUpFilters = ['contactToday', 'dueSoon', 'promised', 'brokePromise', 'noAnswer', 'unreachable', 'disputed', 'reliable'] as const;
export type FollowUpFilter = typeof followUpFilters[number];
export const dateOnly = (date: string | Date) => date instanceof Date ? prismaDateToBusinessDate(date) : date.slice(0, 10);
export const addDays = (date: string, days: number) => new Date(new Date(`${date}T12:00:00Z`).getTime() + days * 86400000).toISOString().slice(0, 10);
export interface PromiseInput {
  createdAt: Date;
  promisedDate: string | Date;
  promisedAmount: string | Decimal;
  status?: string;
  resolvedOn?: string | Date | null;
  paidTowardAmount?: string | Decimal;
}
export interface CollectionPayment {
  paymentDate: string | Date;
  baseAmount: string | Decimal;
  voidedAt?: Date | string | null;
}
export interface ContactInput {
  outcome: string;
  businessDate: string | Date;
  contactedAt: string | Date;
  callBackOn?: string | Date | null;
  voidedAt?: Date | string | null;
}

/** Pure: counts each receipt once in USD, independently of allocation targets. */
export function resolvePromise(promise: PromiseInput, payments: CollectionPayment[], businessDate: string) {
  const from = todayInBusinessTimezone(undefined, promise.createdAt);
  const to = dateOnly(promise.promisedDate);
  const paid = sumMoney(payments.filter(payment => !isPaymentAllocationVoided(payment)
    && dateOnly(payment.paymentDate) >= from && dateOnly(payment.paymentDate) <= to
    && dateOnly(payment.paymentDate) <= businessDate).map(payment => payment.baseAmount));
  const status = paid.greaterThanOrEqualTo(promise.promisedAmount) ? 'KEPT'
    : businessDate > to ? paid.greaterThan(0) ? 'PARTLY_KEPT' : 'BROKEN' : 'OPEN';
  return { status, paidTowardAmount: moneyToApiString(paid) } as const;
}

export interface CollectionBalance {
  outstanding: string;
  overdueAmount: string;
  nextDueDate: string | null;
  obligationCreatedOn?: string | null;
  followUpDueDate?: string | null;
}
export function deriveFollowUp(item: CollectionBalance, contacts: ContactInput[], promises: PromiseInput[], today: string) {
  const history = contacts.filter(contact => !contact.voidedAt && dateOnly(contact.businessDate) <= today)
    .sort((a, b) => new Date(b.contactedAt).getTime() - new Date(a.contactedAt).getTime());
  const latest = history[0];
  const ordered = promises.filter(promise => todayInBusinessTimezone(undefined, promise.createdAt) <= today)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const open = ordered.find(promise => promise.status === 'OPEN');
  const current = open ?? ordered[0];
  const scoreStart = new Date(today + 'T12:00:00Z');
  scoreStart.setUTCMonth(scoreStart.getUTCMonth() - config.scoreMonths);
  const resolved = ordered.filter(promise => ['KEPT', 'PARTLY_KEPT', 'BROKEN'].includes(promise.status ?? '')
    && promise.resolvedOn && dateOnly(promise.resolvedOn) >= scoreStart.toISOString().slice(0, 10) && dateOnly(promise.resolvedOn) <= today);
  const promiseScore = resolved.length ? { kept: resolved.filter(promise => promise.status === 'KEPT').length, total: resolved.length } : null;
  const lastAnswer = history.findIndex(contact => contact.outcome !== 'NO_ANSWER');
  const unanswered = history.slice(0, lastAnswer < 0 ? history.length : lastAnswer)
    .filter(contact => dateOnly(contact.businessDate).slice(0, 7) === today.slice(0, 7)).length;
  const unreachable = latest?.outcome === 'NO_ANSWER' && unanswered >= config.unreachableMisses;
  const broken = current && ['BROKEN', 'PARTLY_KEPT'].includes(current.status ?? '') ? current : undefined;
  const disputed = latest?.outcome === 'DISPUTED';
  let followUpLabel = 'Not contacted';
  if (latest) {
    const date = dateOnly(latest.businessDate);
    followUpLabel = latest.outcome === 'NO_ANSWER' ? unreachable ? 'Unreachable' : unanswered ? `No answer ×${unanswered}` : `No answer · ${date}`
      : latest.outcome === 'CALL_BACK' ? `Call back · ${dateOnly(latest.callBackOn ?? date)}`
      : latest.outcome === 'DISPUTED' ? 'Disputed' : latest.outcome === 'REFUSED' ? 'Refused' : `Reminded · ${date}`;
  }
  // A later contact takes precedence over an old resolved promise.
  const promiseIsCurrent = current && (!latest || latest.outcome === 'PROMISED'
    || dateOnly(current.resolvedOn ?? current.promisedDate) >= dateOnly(latest.businessDate));
  if (open && !disputed) followUpLabel = `Promised $${moneyToApiString(open.promisedAmount)} · ${dateOnly(open.promisedDate)}`;
  else if (promiseIsCurrent && current?.status === 'KEPT') followUpLabel = 'Promise kept';
  else if (promiseIsCurrent && broken) followUpLabel = `Broke promise · ${dateOnly(broken.promisedDate)}`;
  const nextDue = item.followUpDueDate ?? item.nextDueDate;
  const dueSoon = Boolean(nextDue && nextDue >= today && nextDue <= addDays(today, config.dueSoonDays));
  const reminded = history.some(contact => ['REMINDED', 'PROMISED'].includes(contact.outcome)
    && dateOnly(contact.businessDate) >= (item.obligationCreatedOn ?? today));
  let followUpReason: string | null = null;
  const owing = new Decimal(item.outstanding).greaterThan(0);
  if (owing && !disputed && !(open && dateOnly(open.promisedDate) > today)) {
    if (open && dateOnly(open.promisedDate) === today) followUpReason = 'Promise due today';
    else if (broken && (!latest || dateOnly(latest.businessDate) < dateOnly(broken.resolvedOn ?? addDays(dateOnly(broken.promisedDate), 1)))) followUpReason = 'Broke a promise';
    else if (latest?.outcome === 'CALL_BACK' && latest.callBackOn && dateOnly(latest.callBackOn) <= today) followUpReason = 'Call back due';
    else if (latest?.outcome === 'NO_ANSWER' && dateOnly(latest.businessDate) <= addDays(today, -config.retryDays)) followUpReason = 'No answer retry';
    else if (new Decimal(item.overdueAmount).greaterThan(0) && (!latest || dateOnly(latest.businessDate) <= addDays(today, -config.recontactDays))) followUpReason = 'Overdue';
    else if (dueSoon && !reminded) followUpReason = 'Due soon';
  }
  const matches: Record<FollowUpFilter, boolean> = {
    contactToday: Boolean(followUpReason), dueSoon: owing && dueSoon, promised: owing && Boolean(open),
    brokePromise: owing && Boolean(broken), noAnswer: owing && latest?.outcome === 'NO_ANSWER',
    unreachable: owing && unreachable, disputed: owing && disputed,
    reliable: owing && Boolean(promiseScore && promiseScore.total >= config.reliableMinimumPromises && promiseScore.kept * 100 >= promiseScore.total * config.reliablePercent),
  };
  return { followUpLabel, followUpReason, openPromise: open ? { amount: moneyToApiString(open.promisedAmount), date: dateOnly(open.promisedDate) } : null, promiseScore, matches };
}
