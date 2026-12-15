// No imports on purpose: the outbox reads this, and the outbox must stay loadable on its own.
/** What the PC answered to a queued return, from the outbox row's result. */
export type ReturnAnswer =
  | { outcome: 'POSTED'; returnNumber: string | null }
  | { outcome: 'REQUESTED'; messages: string[] };
export function returnAnswer(result: string | null | undefined): ReturnAnswer | null {
  try {
    const value = JSON.parse(result ?? '{}') as { outcome?: string; returnNumber?: string; approvalMessages?: unknown };
    if (value.outcome === 'POSTED') return { outcome: 'POSTED', returnNumber: value.returnNumber ?? null };
    if (value.outcome === 'REQUESTED') return { outcome: 'REQUESTED', messages: Array.isArray(value.approvalMessages) ? value.approvalMessages.filter((m): m is string => typeof m === 'string') : [] };
  } catch { /* an answer that is not ours */ }
  return null;
}
export function returnAnswerText(answer: ReturnAnswer) {
  if (answer.outcome === 'POSTED') return answer.returnNumber ? `Return ${answer.returnNumber} posted` : 'Return posted';
  return answer.messages.length ? `Needs approval: ${answer.messages.join('; ')}` : 'Needs approval from an admin';
}
