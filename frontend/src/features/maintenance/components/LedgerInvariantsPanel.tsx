import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui';
import { useAuth } from '../../../hooks/useAuth';
import { useLedgerInvariants } from '../hooks/useMaintenance';
import type { LedgerInvariantCheck, LedgerInvariants } from '../types/maintenance.types';

const STATUS = {
  OK: { label: 'OK / سليم', className: 'bg-emerald-50 text-emerald-800' },
  FAILED: { label: 'Failed / خطأ', className: 'bg-red-50 text-red-800' },
  HAS_EXCEPTIONS: { label: 'To check / للمراجعة', className: 'bg-amber-50 text-amber-900' },
} as const;
const CHECK_LABELS: Record<string, string> = {
  TREASURY_EXPENSE_LIFECYCLE: 'Expense vouchers and reversals match / سندات المصاريف وعكسها متطابقة',
  TREASURY_CHEQUE_LIFECYCLE: 'Cheque statuses match their vouchers / حالات الشيكات تطابق سنداتها',
  TREASURY_CHEQUE_WALLETS: 'Posted and spendable wallet balances match cheques / رصيد محفظة الشيكات المرحّل والمتاح يطابق الشيكات',
  TREASURY_EXCHANGE_PAIR_AND_GAIN: 'Exchange voucher pairs and saved gains match / سندا الصرف والربح المحفوظ متطابقة',
  TREASURY_ADVANCE_BALANCES: 'Advances reconcile without overuse / السلف متطابقة دون استعمال زائد',
  TREASURY_MANAGEMENT_PROFIT_PARITY: 'Management sales and COGS match the profit report / مبيعات وتكلفة التقرير الإداري تطابق تقرير الربح',
  TREASURY_OVERDUE_UNDEPOSITED: 'Overdue cheques still on hand / شيكات متأخرة لم تودع',
  TREASURY_BOX_EQUALS_ENTRIES: 'Box balances match their entries / أرصدة الصناديق تطابق حركاتها',
  TREASURY_VOUCHER_ENTRIES: 'Vouchers match their entries and sources / السندات تطابق حركاتها ومصادرها',
  TREASURY_CUSTOMER_PAYMENT_LIFECYCLE: 'Customer receipts and reversals match payments / سندات القبض والعكس تطابق دفعات الزبائن',
  TREASURY_CASH_REFUND_VOUCHERS: 'Cash refunds have matching vouchers / الردود النقدية لها سندات مطابقة',
  TREASURY_SUPPLIER_PAYMENT_LIFECYCLE: 'Supplier payouts and reversals match their records / سندات دفع الموردين وعكسها تطابق سجلاتها',
  TREASURY_OPENED_NEGATIVE_BOXES: 'Counted boxes respect their cash limits / الصناديق المعدودة تلتزم بحدود أرصدتها',
  TREASURY_PENDING_HANDOVERS: 'Handovers awaiting a receiver / تسليمات بانتظار المستلم',
  TREASURY_OPEN_SHORTAGES: 'Staff shortages awaiting settlement / نواقص العهدة بانتظار التسديد',
  TREASURY_CUSTODY_BELOW_ZERO: 'Custody below zero — review / عهدة تحت الصفر — للمراجعة',
  INVENTORY_VALUE_EQUALS_LEDGER: 'Inventory value matches its history / قيمة المخزون تطابق سجلها',
  INVENTORY_AVERAGE_EQUALS_VALUE: 'Average cost matches inventory value / متوسط التكلفة يطابق قيمة المخزون',
  INVENTORY_VALUE_REQUIRES_QUANTITY: 'Inventory value has matching units / قيمة المخزون لها وحدات مطابقة',
  VALUED_QUANTITY_EQUALS_STOCK: 'Valued units match stock, goods in transit and held exceptions / الوحدات المقيّمة تطابق المخزون والبضاعة قيد النقل والمحجوز',
  NEW_FULFILLMENTS_HAVE_COST: 'New stock deductions have saved costs / إخراج المخزون الجديد له تكلفة محفوظة',
  NEW_SELLABLE_RETURNS_HAVE_COST: 'New sellable returns have saved costs / المرتجعات الصالحة الجديدة لها تكلفة محفوظة',
  MISSING_COST_STOCK: 'Stock still needs a purchase cost / مخزون يحتاج إلى تكلفة شراء',
  STOCK_EQUALS_BRANCHES: 'Total equals branches plus unassigned / الإجمالي يساوي الفروع وغير الموزع',
  BRANCH_STOCK_EQUALS_MOVEMENTS: 'Branch quantities match their history / كميات الفروع تطابق سجل الحركات',
  UNASSIGNED_STOCK_EQUALS_MOVEMENTS: 'Unassigned quantity matches its history / الكمية غير الموزعة تطابق سجلها',
  IN_TRANSIT_EQUALS_MOVEMENTS: 'Goods in transit match transfer history / البضاعة قيد النقل تطابق سجل التحويلات',
  TRANSFER_HAS_MOVEMENTS: 'Every transfer has its stock movements / لكل تحويل حركات مخزون مطابقة',
  EXCEPTION_HELD_EQUALS_MOVEMENTS: 'Held exception units match their history / الوحدات المحجوزة تطابق سجل حركاتها',
  WAREHOUSE_STOCK_WITHIN_BRANCH: 'Warehouses hold no more than their branch / المستودعات لا تتجاوز مخزون فرعها',
  UNASSIGNED_STOCK_REMAINS: 'Stock still needs a branch / مخزون يحتاج إلى توزيع على الفروع',
};

const FIELD_LABELS: Record<string, string> = {
  balance: 'Box balance / رصيد الصندوق', entryBalance: 'Entries total / مجموع الحركات', amount: 'Amount / المبلغ',
  ageHours: 'Age (hours) / العمر بالساعات', source: 'Source / المصدر', reason: 'Reason / السبب',
  liveCount: 'Current vouchers / السندات الحالية', originalCount: 'Original vouchers / السندات الأصلية',
  reversedCount: 'Reversed vouchers / السندات المعكوسة', matchingCount: 'Matching vouchers / السندات المطابقة',
  entryCount: 'Entry count / عدد الحركات', voucherCount: 'Voucher count / عدد السندات',
  averageCostUsd: 'Average cost (USD) / متوسط التكلفة بالدولار', expectedAverageCostUsd: 'Expected average (USD) / المتوسط المتوقع بالدولار',
  inventoryValueUsd: 'Inventory value (USD) / قيمة المخزون بالدولار', expectedValueUsd: 'Expected value (USD) / القيمة المتوقعة بالدولار',
  costStartingValueUsd: 'Starting value (USD) / القيمة الافتتاحية بالدولار', movementCostUsd: 'Movement value (USD) / قيمة الحركات بالدولار',
  adjustmentCostUsd: 'Value adjustments (USD) / تسويات القيمة بالدولار', valuedQuantity: 'Valued units / الوحدات المقيّمة',
  inTransitQuantity: 'Units in transit / الوحدات قيد النقل', heldQuantity: 'Units held / الوحدات المحجوزة', movementHeld: 'Held by movements / المحجوز حسب الحركات', costBasis: 'Cost basis / أساس التكلفة', createdAt: 'Recorded / سُجّل',
  branchId: 'Branch / الفرع', branchQuantity: 'Branches / الفروع', startingQuantity: 'Migration start / رصيد الترحيل',
  unassignedQuantity: 'Unassigned / غير موزع', unassignedStartingQuantity: 'Unassigned at migration / غير موزع عند الترحيل',
  movementQuantity: 'Movements / الحركات', expectedInTransit: 'Sent units / الوحدات المرسلة', movementInTransit: 'In transit / قيد النقل',
  stockQuantity: 'Stock', movementSum: 'Sum of movements', reportedOutstanding: 'Shown balance', independentOutstanding: 'Balance from documents',
  difference: 'Difference', issues: 'Why', status: 'Status', remainingAmount: 'Remaining', currency: 'Currency', settlement: 'Settlement',
  issue: 'Problem', matchedBy: 'Found by', issuedAmount: 'Credit issued', appliedAmount: 'Credit used', deliveredAt: 'Delivered',
  productName: 'Product', quantity: 'Quantity', updatedAt: 'Last change',
};

/** Settings → Maintenance, admin only. Runs when asked, and changes nothing. */
export function LedgerInvariantsPanel() {
  const {user} = useAuth();
  const check = useLedgerInvariants();
  if (user?.role !== 'ADMIN') return <p role="status" className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">Only administrators can view money and stock checks. / يمكن للمسؤولين فقط عرض فحوصات الأموال والمخزون.</p>;
  return <section aria-busy={check.isFetching} className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="text-sm font-semibold text-slate-800">Money and stock checks / فحص الأموال والمخزون</h3>
        <p className="mt-1 text-xs text-slate-600">Finds records that do not add up. It only reads; nothing is changed. / يعرض السجلات غير المتطابقة دون تغييرها.</p>
      </div>
      <Button size="sm" variant="secondary" isLoading={check.isFetching} onClick={() => { void check.refetch(); }}>Run checks / تشغيل الفحص</Button>
    </div>
    {check.isError && <p role="alert" className="mt-3 text-sm text-red-700">The checks could not run. Try again. / تعذر تشغيل الفحص.</p>}
    {check.isFetching && <p role="status" className="mt-3 text-sm text-brand-700">Checking money and stock… / جارٍ فحص الأموال والمخزون…</p>}
    {!check.isFetching && !check.isError && !check.data && <p className="mt-3 text-xs text-slate-600">Run checks to see the latest results. / شغّل الفحص لعرض أحدث النتائج.</p>}
    {!check.isFetching && !check.isError && check.data && <LedgerInvariantsResult report={check.data} />}
  </section>;
}

export function LedgerInvariantsResult({ report }: { report: LedgerInvariants }) {
  if (!report.available) return <p role="alert" className="mt-3 text-sm text-amber-900">{report.message}</p>;
  if (!report.checks.length) return <p role="status" className="mt-3 text-sm text-slate-700">No checks were returned. Run the checks again. / لم تظهر فحوصات. شغّل الفحص مجددًا.</p>;
  return <div className="mt-3 space-y-2">
    <p role="status" className="text-sm font-semibold text-slate-800">
      {report.failed || report.exceptions ? `${report.failed} failed, ${report.exceptions} to check / أخطاء: ${report.failed}، للمراجعة: ${report.exceptions}` : 'Everything adds up / كل شيء سليم'}
      <time dateTime={report.checkedAt} className="mt-1 block text-xs font-normal text-slate-500"><bdi>{new Date(report.checkedAt).toLocaleString('en-GB')}</bdi></time>
    </p>
    <ul className="space-y-2">{report.checks.map((item) => <CheckRow key={item.key} check={item} />)}</ul>
  </div>;
}

function CheckRow({ check }: { check: LedgerInvariantCheck }) {
  const status = STATUS[check.status];
  const heading = <><span className="min-w-0 flex-1">{CHECK_LABELS[check.key] ?? check.description}</span>{check.count > 0 && <span className="text-xs tabular-nums text-slate-600">{check.count}</span>}<span className={`shrink-0 rounded px-2 py-0.5 text-xs font-semibold ${status.className}`}>{status.label}</span></>;
  if (!check.rows.length) return <li className="flex flex-wrap items-center gap-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm">{heading}</li>;
  return <li className="rounded-md border border-slate-200 bg-white text-sm">
    <details open={check.status === 'FAILED'}>
      <summary className="flex min-h-10 cursor-pointer flex-wrap items-center gap-3 rounded-md px-3 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600">{heading}</summary>
      <ul className="divide-y divide-slate-100 border-t border-slate-100">{check.rows.map((row, index) => <RecordRow key={index} row={row} />)}</ul>
      {check.count > check.rows.length && <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-600">Showing the first {check.rows.length} of {check.count}. / عرض أول {check.rows.length} من {check.count}.</p>}
    </details>
  </li>;
}

function RecordRow({ row }: { row: Record<string, unknown> }) {
  const link = recordLink(row);
  const facts = Object.entries(row).filter(([key, value]) => FIELD_LABELS[key] && value !== null && value !== '');
  return <li className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-3 py-2 text-xs">
    {link ? <Link className="user-text font-semibold text-brand-700 hover:underline" dir="auto" to={link.to}>{link.label}</Link> : <span className="font-semibold">Record</span>}
    {facts.map(([key, value]) => <span key={key} className="text-slate-700">{FIELD_LABELS[key]}: <bdi className="font-medium">{factText(key, value)}</bdi></span>)}
  </li>;
}

function factText(key: string, value: unknown): string {
  if (Array.isArray(value)) return value.join('; ');
  if (key === 'issue' || key === 'matchedBy' || key === 'status' || key === 'settlement') return String(value).replaceAll('_', ' ').toLowerCase();
  if (key === 'updatedAt' || key === 'deliveredAt') return String(value).slice(0, 10);
  return String(value);
}

/** The screen that shows the record. Debts, plans and credits open from their customer. */
export function recordLink(row: Record<string, unknown>): { to: string; label: string } | null {
  const text = (key: string) => (typeof row[key] === 'string' && row[key] ? row[key] as string : null);
  if (text('voucherId')) return { to: `/treasury/vouchers/${text('voucherId')}/print`, label: text('number') ?? 'Treasury voucher / سند صندوق' };
  if (text('boxId')) return { to: `/treasury?boxId=${text('boxId')}`, label: text('name') ?? 'Funds box / الصندوق' };
  if (text('paymentId')) return { to: `/payments/${text('paymentId')}/receipt`, label: 'Payment receipt / إيصال دفعة' };
  if (text('transactionId')) return { to: text('supplierId') ? `/suppliers/${text('supplierId')}` : '/supplier-ledger', label: 'Supplier ledger / كشف المورد' };
  if (text('shortageId')) return { to: '/treasury?tab=shortages', label: 'Staff shortage / نقص عهدة' };
  if (text('transferId')) return { to: `/inventory/transfers/${text('transferId')}`, label: text('number') ?? 'Transfer / تحويل' };
  if (text('returnId')) return {to: `/sales-returns/${text('returnId')}`, label: 'Sales return / مرتجع مبيعات'};
  if (text('orderId')) return { to: `/sales-orders/${text('orderId')}`, label: text('orderNumber') ?? 'Sale' };
  const customer = row.customer as { id?: string; name?: string } | undefined;
  if (customer?.id) return { to: `/customers/${customer.id}`, label: customer.name ?? 'Customer' };
  if (text('customerId')) return { to: `/customers/${text('customerId')}`, label: 'Customer / الزبون' };
  if (text('productId')) return { to: `/products?search=${encodeURIComponent(text('sku') ?? text('name') ?? '')}`, label: text('name') ?? 'Product' };
  return null;
}
