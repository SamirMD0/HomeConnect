import { REPORT_CATALOG, isPhoneCostReport } from '@shared/report-catalog';
import { summaryFor } from '@shared/report-columns';

/**
 * Reports hub as plain data: the owner's pinned picks (shared with Home),
 * the grouped sections of plan §4.4, and a headline figure read only from
 * answers already in the cache (never a new request just for a tile).
 */
export type CatalogReport = (typeof REPORT_CATALOG)[number];

/** Fixed picks (the same four as Home) until the owner can choose. */
export const pinnedReports = [
  { id: 'sales-summary', headline: 'Net sales' },
  { id: 'receivables-aging', headline: 'Total receivables' },
  { id: 'cash-flow', headline: 'Net cash flow' },
  { id: 'low-stock', headline: 'Products to reorder' },
] as const;

export type SectionKey = 'sales' | 'money' | 'customers' | 'suppliers' | 'stock' | 'more';
const sectionTitles: Record<SectionKey, string> = {
  sales: 'Sales',
  money: 'Money',
  customers: 'Customers',
  suppliers: 'Suppliers',
  stock: 'Stock',
  more: 'More',
};

/** Plan §4.4 picks first, in this order. */
const planned: Record<Exclude<SectionKey, 'more'>, string[]> = {
  sales: ['sales-summary', 'sales-by-product', 'sales-by-customer', 'profit', 'monthly-review'],
  money: ['cash-flow', 'customer-payments'],
  customers: ['receivables-aging', 'customers-not-paid', 'customers-paid', 'customer-debts', 'new-customers', 'customer-financial-integrity'],
  suppliers: ['suppliers-paid', 'suppliers-not-paid', 'products-sent-to-company', 'products-bought', 'product-cost-changes'],
  stock: ['inventory-valuation', 'low-stock'],
};
/** Reports the plan doesn't name still appear, after the picks, by their PC category. */
const byCategory: Record<string, SectionKey> = {
  sales: 'sales',
  finance: 'money',
  customers: 'customers',
  suppliers: 'suppliers',
  inventory: 'stock',
};
const moneyIds = new Set(['financial-activity']);

/** Short tile names (≤ 4 words); the full PC title stays inside the report. */
const shortTitles: Record<string, string> = {
  'products-sent-to-company': 'Sent to companies',
  'low-stock': 'Low stock',
  'inventory-valuation': 'Stock valuation',
  'customers-not-paid': 'Did not pay',
  'customers-paid': 'Paid us',
  'customer-financial-integrity': 'Customer checks',
  'supplier-financial-integrity': 'Supplier checks',
  'customer-debt-snapshot': 'Debt snapshot',
  'receiving-reconciliation': 'Receiving check',
  'supplier-aging': 'Payables aging',
  'product-cost-changes': 'Cost changes',
};
const categoryNames: Record<string, string> = {
  sales: 'Sales',
  finance: 'Money',
  customers: 'Customers',
  suppliers: 'Suppliers',
  inventory: 'Stock',
  overview: 'Overview',
};
export const categoryName = (category: string) => categoryNames[category] ?? category;
/** Sentence case for display ("Sales by Product" -> "Sales by product"); all-caps words like VAT stay. */
export const sentenceCase = (title: string) =>
  title
    .split(' ')
    .map((word, index) => (word.length > 1 && word === word.toUpperCase() ? word : index ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join(' ');

const catalogTitle = (id: string) => REPORT_CATALOG.find((report) => report.id === id)?.title ?? id;
/** The one short display name of a report (tiles, pinned, Home, ⋯ menus), sentence case. */
export const reportName = (id: string) => shortTitles[id] ?? sentenceCase(catalogTitle(id));
/** The full report name for the report screen header, sentence case (the PC catalog is unchanged). */
export const reportTitle = (id: string) => sentenceCase(catalogTitle(id));
export const tileTitle = (report: Pick<CatalogReport, 'id'>) => reportName(report.id);

export function reportSections(catalog: readonly CatalogReport[] = REPORT_CATALOG) {
  const byId = new Map(catalog.map((report) => [report.id as string, report]));
  const used = new Set<string>();
  const sections = (Object.keys(sectionTitles) as SectionKey[]).map((key) => ({ key, title: sectionTitles[key], reports: [] as CatalogReport[] }));
  const add = (key: SectionKey, report: CatalogReport | undefined) => {
    if (!report || isPhoneCostReport(report.id) || used.has(report.id)) return;
    used.add(report.id);
    sections.find((section) => section.key === key)!.reports.push(report);
  };
  for (const [key, ids] of Object.entries(planned) as [SectionKey, string[]][]) ids.forEach((id) => add(key, byId.get(id)));
  for (const report of catalog) add(moneyIds.has(report.id) ? 'money' : (byCategory[report.category] ?? 'more'), report);
  return sections.filter((section) => section.reports.length);
}

/** Local search over titles, categories and descriptions. */
export function searchReports(term: string, catalog: readonly CatalogReport[] = REPORT_CATALOG) {
  const query = term.trim().toLocaleLowerCase();
  if (!query) return [];
  return catalog.filter((report) => !isPhoneCostReport(report.id) && `${report.title} ${tileTitle(report)} ${report.category} ${report.description}`.toLocaleLowerCase().includes(query));
}

/**
 * The first summary figure of a report answer already in the cache. Screens
 * cache either the whole report (`{ summary }`) or just its summary.
 */
export function cachedFigure(slice: string, data: unknown, headline?: string): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const record = data as Record<string, unknown>;
  if (record.cloudMissing) return undefined;
  const summary = 'summary' in record ? (record.summary as Record<string, unknown> | undefined) : record;
  // A money figure reads on its own ("$1,240.00"); a bare count ("0") does not.
  const figures = summaryFor(slice, summary);
  return (figures.find((figure) => figure.label === headline) ?? figures.find((figure) => figure.money) ?? figures[0])?.text;
}
