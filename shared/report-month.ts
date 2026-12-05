/** Calendar months for the two collection reports; dates travel as custom ranges. */
export function isCollectionReport(slice: string) {
  return slice === 'collections-follow-up' || slice === 'customers-paid' || slice === 'customers-not-paid';
}

export function currentBusinessMonth(now = new Date(), timeZone = 'Asia/Beirut'): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(now);
  return `${parts.find(part => part.type === 'year')!.value}-${parts.find(part => part.type === 'month')!.value}`;
}

export function collectionMonthQuery(month: string) {
  const [year, number] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year!, number!, 0)).getUTCDate();
  return { period: 'custom' as const, from: `${month}-01`, to: `${month}-${lastDay}` };
}

export function monthLabel(month: string) {
  return new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function shiftReportMonth(month: string, direction: -1 | 1, current = currentBusinessMonth()) {
  const date = new Date(`${month}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + direction);
  const shifted = date.toISOString().slice(0, 7);
  return shifted > current ? current : shifted;
}
