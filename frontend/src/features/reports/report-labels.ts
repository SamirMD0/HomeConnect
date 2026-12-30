/**
 * Arabic wording for report screens. Reports read "English / Arabic", except the
 * product and inventory reports, which are English only. Arabic is always kept
 * in its own element or after a slash, never mixed into a figure.
 */
import { costReportArabic } from './components/cost-report-labels';

/** For filters, buttons and messages: one string, or English alone. */
export const both = (en: string, ar: string, englishOnly = false) => (englishOnly ? en : `${en} / ${ar}`);

/** A heading this file knows in Arabic, as one bilingual string. */
export const named = (label: string) => (reportArabic[label] ? `${label} / ${reportArabic[label]}` : label);

/** Column and total headings, keyed by the English label. */
export const reportArabic: Record<string, string> = {
  ...costReportArabic,
  Age: 'العمر', 'Age band': 'الفئة العمرية', Allocations: 'التوزيعات', Amount: 'المبلغ',
  'Average order': 'متوسط الطلب', 'Avg price': 'متوسط السعر', Before: 'قبل', Broke: 'أخلّ', 'Broke a promise': 'أخلّوا بالوعد',
  Broken: 'وعود مخلّة', Change: 'التغير', Changed: 'تغيّر', 'Changed by': 'غيّره', Collected: 'المحصّل', Contacts: 'الاتصالات',
  Created: 'أُنشئ', Credits: 'أرصدة دائنة', Currency: 'العملة', 'Customers checked': 'عملاء تم فحصهم',
  'Customers contacted': 'عملاء تم الاتصال بهم', 'Customers owing': 'عملاء مدينون', 'Customers with debt': 'عملاء عليهم دين',
  Date: 'التاريخ', 'Days overdue': 'أيام التأخير', 'Days unpaid': 'أيام دون دفع', Decreases: 'تخفيضات',
  Description: 'الوصف', Difference: 'الفرق', Direction: 'الاتجاه', Documents: 'المستندات', Due: 'المستحق',
  'Due date': 'تاريخ الاستحقاق', 'Due soon': 'يستحق قريباً', 'Due soon USD': 'يستحق قريباً بالدولار',
  'FIFO settled USD': 'المسدّد بالأقدم أولاً', 'From customers': 'من العملاء', Fulfillment: 'التسليم',
  'Future USD': 'مستحق لاحقاً', 'Gross sales': 'إجمالي المبيعات', Increases: 'زيادات', Independent: 'المحسوب باستقلال',
  Issues: 'المشاكل', 'Kept amount': 'المبلغ الموفى', Kept: 'موفى', 'Last payment': 'آخر دفعة', 'Left unpaid': 'غير المدفوع',
  Lines: 'الأسطر', 'Lines checked': 'أسطر تم فحصها', 'Linked bill': 'الفاتورة المرتبطة', 'Linked debt': 'الدين المرتبط',
  Method: 'الطريقة', 'Money in': 'المقبوض', 'Money out': 'المدفوع', Mismatches: 'غير متطابق', Movements: 'الحركات',
  'Native balances': 'أرصدة العملات', 'Net cash flow': 'صافي النقد', 'Net change': 'صافي التغير',
  'Net ledger USD': 'صافي الدفتر', 'Net sales': 'صافي المبيعات', 'New bills': 'فواتير جديدة', 'New cost': 'التكلفة الجديدة',
  'New customers': 'عملاء جدد', 'New owed': 'دين جديد', 'New selling': 'سعر البيع الجديد', 'No answer': 'لا رد',
  Obligations: 'الالتزامات', OK: 'سليم', 'Old cost': 'التكلفة السابقة', 'Old selling': 'سعر البيع السابق',
  Original: 'الأصلي', 'Original USD': 'الأصلي بالدولار', 'Original transaction': 'الحركة الأصلية', Outstanding: 'غير المسدد',
  Overdue: 'المتأخر', 'Overdue USD': 'المتأخر بالدولار', 'Over 30 days': 'أكثر من ٣٠ يوماً',
  'Over 60 days': 'أكثر من ٦٠ يوماً', 'Over 90 days': 'أكثر من ٩٠ يوماً', 'Owed at start': 'المستحق في البداية',
  Paid: 'المدفوع', 'Paid or credited': 'مدفوع أو مقيّد', 'Paid to suppliers': 'مدفوع للموردين', Payments: 'الدفعات',
  Posted: 'مرحّل', 'Pricing mode': 'طريقة التسعير', Promised: 'الموعود', 'Promised amount': 'المبلغ الموعود',
  'Products sold': 'منتجات مباعة', Quantity: 'الكمية', Reason: 'السبب', Receipt: 'الإيصال', Received: 'المستلم',
  Reference: 'المرجع', 'Refunded to customers': 'مردود للعملاء', Refunds: 'المبالغ المردودة', Remaining: 'المتبقي',
  'Remaining USD': 'المتبقي بالدولار', Reported: 'المسجّل', Returned: 'المرتجع', Returns: 'المرتجعات',
  'Running total': 'المجموع المتراكم', 'Sales (ex VAT)': 'المبيعات دون الضريبة', Source: 'المصدر', Status: 'الحالة',
  'Status at month end': 'الحالة في آخر الشهر', 'Still owed': 'ما زال مستحقاً', Supplier: 'المورد',
  'Suppliers checked': 'موردون تم فحصهم', 'Suppliers paid': 'موردون مدفوع لهم', 'Suppliers not paid': 'موردون لم يُدفع لهم',
  Timestamp: 'الوقت', 'To suppliers': 'إلى الموردين', Total: 'الإجمالي', 'Total overdue': 'إجمالي المتأخر',
  'Total payables USD': 'إجمالي المستحق للموردين', 'Total receivables': 'إجمالي المستحق لنا', Transactions: 'الحركات',
  Type: 'النوع', 'Unapplied payments/credits USD': 'دفعات غير موزعة', Unpaid: 'غير المدفوع', 'Unpaid orders': 'طلبات غير مدفوعة',
  'Unscheduled / No Due Date': 'بلا تاريخ استحقاق', Unreachable: 'تعذّر الوصول إليهم', 'Units sold': 'وحدات مباعة',
  VAT: 'الضريبة', Voided: 'ملغى',
  Order: 'الطلب', Payment: 'الدفع', Result: 'النتيجة', 'Status now': 'الحالة الآن',
  'Total sales': 'إجمالي المبيعات', 'Cash refunds': 'مبالغ نقدية مردودة', 'Store credit issued': 'رصيد متجر صادر',
  Suppliers: 'الموردون', Opening: 'الرصيد الافتتاحي', 'New amount': 'مبلغ جديد', 'Counter cash (not receivable)': 'نقد مباشر خارج الديون',
  'Return credits': 'أرصدة المرتجعات', Adjustments: 'التسويات', Closing: 'الرصيد الختامي',
  'Customers requiring attention': 'عملاء يحتاجون متابعة', 'Active customers': 'العملاء النشطون', 'Paid in period': 'دفعوا في الفترة',
  'Did not pay': 'لم يدفعوا', 'Supplier position': 'وضع الموردين', 'Current amount owed': 'المستحق حالياً',
  'Suppliers with balance': 'موردون لهم رصيد', 'Inventory now': 'المخزون الآن', 'Tracked products': 'منتجات متابَعة',
  'Low stock': 'مخزون منخفض', 'Out of stock': 'نفد من المخزون', 'Total units': 'إجمالي الوحدات', 'Movements today': 'حركات اليوم',
  'Awaiting stock deduction': 'بانتظار الخصم من المخزون', 'Review sales': 'راجع المبيعات', 'Follow up customers': 'تابع العملاء',
  'Review suppliers': 'راجع الموردين', 'Check inventory': 'راجع المخزون',
  'Business health': 'وضع العمل', 'Customer debt added': 'ديون عملاء جديدة', 'Customer collected': 'المحصّل من العملاء',
  'Supplier debt added': 'ديون موردين جديدة', 'Supplier paid': 'المدفوع للموردين', 'Customer receivables': 'المستحق على العملاء',
  'Supplier payables': 'المستحق للموردين', 'Units received': 'وحدات مستلمة', 'Cashflow pressure': 'ضغط السيولة',
  'Customer debt growth': 'نمو ديون العملاء', 'Supplier debt growth': 'نمو ديون الموردين', Collections: 'التحصيل',
  'Supplier payments': 'دفعات الموردين', 'Net collection position': 'صافي التحصيل', 'Unpaid customer sales': 'مبيعات عملاء غير مدفوعة',
  'Owed to suppliers': 'المستحق للموردين', 'Sales vs debt': 'المبيعات مقابل الديون', 'Unpaid share of sales': 'نسبة غير المدفوع من المبيعات',
  'Top customers by outstanding': 'أكبر العملاء المدينين', 'Paid this period': 'المدفوع في الفترة', 'Receiving with no bill': 'استلام بلا فاتورة',
  'Top suppliers owed': 'أكبر الموردين المستحق لهم', 'Inventory position': 'وضع المخزون', 'Received not sold': 'مستلم ولم يُبَع',
  'Risk & actions': 'المخاطر والإجراءات', 'By branch': 'حسب الفرع',
  'Customers with Debt': 'عملاء عليهم دين', 'Total Outstanding': 'إجمالي غير المسدد', 'Single Debts': 'الديون',
  'Installment Plans': 'خطط التقسيط', 'Due by Month End': 'المستحق حتى آخر الشهر', 'Overdue at Month End': 'المتأخر في آخر الشهر',
  'New Debts': 'ديون جديدة', 'New Plans': 'خطط تقسيط جديدة', 'Payments Received': 'الدفعات المستلمة', 'Net Change': 'صافي التغير',
  'Customers Affected': 'عملاء شملتهم الحركة',
};

export const categoryArabic: Record<string, string> = {
  overview: 'نظرة عامة', sales: 'المبيعات', finance: 'النقد والربح',
  customers: 'العملاء', suppliers: 'الموردون', inventory: 'المخزون',
};

/** Shown under the English title. Inventory reports are English only, so they have none. */
export const reportTitleArabic: Record<string, string> = {
  'management-profit-loss': 'الأرباح والخسائر (إداري)',
  'sales-summary': 'ملخص المبيعات',
  'sales-by-product': 'المبيعات حسب المنتج',
  'sales-by-customer': 'المبيعات حسب العميل',
  'cash-flow': 'حركة النقد',
  profit: 'الربح',
  'suppliers-paid': 'موردون مدفوع لهم',
  'suppliers-not-paid': 'موردون لم يُدفع لهم',
  'products-sent-to-company': 'منتجات أُرسلت إلى الشركات',
  'monthly-review': 'المراجعة الشهرية',
  analysis: 'التحليل',
  'receivables-aging': 'أعمار ديون العملاء',
  'customers-not-paid': 'عملاء لم يدفعوا',
  'collections-follow-up': 'متابعة التحصيل',
  'customers-paid': 'عملاء دفعوا',
  'new-customers': 'العملاء الجدد',
  'customer-debts': 'ديون العملاء',
  'customer-financial-integrity': 'تدقيق حسابات العملاء',
  'customer-payments': 'دفعات العملاء',
  'customer-debt-snapshot': 'ديون العملاء آخر الشهر',
  'financial-activity': 'الحركة المالية للشهر',
  'supplier-debts': 'ديون الموردين',
  'supplier-aging': 'أعمار مستحقات الموردين',
  'supplier-financial-integrity': 'تدقيق حسابات الموردين',
  'supplier-receiving': 'استلام البضاعة من الموردين',
  sales: 'المبيعات',
  'unpaid-sales': 'مبيعات غير مدفوعة',
};

/** Values a report shows as words: statuses, methods and types, never the stored code. */
const valueLabels: Record<string, [en: string, ar: string]> = {
  PAID: ['Paid', 'مدفوع'], UNPAID: ['Unpaid', 'غير مدفوع'], PARTIALLY_PAID: ['Partially paid', 'مدفوع جزئياً'],
  PAID_IN_FULL: ['Paid in full', 'مدفوع بالكامل'], PARTLY_PAID: ['Partly paid', 'مدفوع جزئياً'], OVERDUE: ['Overdue', 'متأخر'],
  DUE_SOON: ['Due soon', 'يستحق قريباً'], FUTURE: ['Future', 'لاحقاً'], UNSCHEDULED: ['Unscheduled', 'بلا موعد'],
  DRAFT: ['Draft', 'مسودة'], CONFIRMED: ['Confirmed', 'مؤكد'], PREPARING: ['Preparing', 'قيد التحضير'],
  READY_FOR_DELIVERY: ['Ready for delivery', 'جاهز للتوصيل'], OUT_FOR_DELIVERY: ['Out for delivery', 'في الطريق'],
  DELIVERED: ['Delivered', 'تم التسليم'], PARTIALLY_RETURNED: ['Partially returned', 'مرتجع جزئياً'],
  RETURNED: ['Returned', 'مرتجع'], CANCELLED: ['Cancelled', 'ملغى'],
  CASH: ['Cash', 'نقداً'], CARD: ['Card', 'بطاقة'], BANK_TRANSFER: ['Bank transfer', 'تحويل مصرفي'], OTHER: ['Other', 'أخرى'],
  CHECK: ['Cheque', 'شيك'], POSTED: ['Posted', 'مرحّل'], VOIDED: ['Voided', 'ملغى'], REVERSED: ['Reversed', 'معكوس'],
  OK: ['OK', 'سليم'], MISMATCH: ['Mismatch', 'غير متطابق'], OUT_OF_STOCK: ['Out of stock', 'نفد'], LOW: ['Low', 'منخفض'],
  ACTIVE: ['Active', 'نشط'], ARCHIVED: ['Archived', 'مؤرشف'], NEVER: ['Never', 'لم يدفع'], WALK_IN: ['Walk-in', 'زبون عابر'],
  SUPPLIER_DEBT: ['Supplier bill', 'فاتورة مورد'], SUPPLIER_PAYMENT: ['Supplier payment', 'دفعة لمورد'],
  SUPPLIER_CREDIT: ['Supplier credit', 'رصيد من مورد'], SUPPLIER_ADJUSTMENT: ['Supplier adjustment', 'تسوية مورد'],
  INCREASE_OWED: ['Increases what we owe', 'يزيد المستحق'], DECREASE_OWED: ['Decreases what we owe', 'يخفّض المستحق'],
  CURRENT: ['Current / Not Due', 'غير مستحق بعد'], NO_DUE_DATE: ['Unscheduled / No Due Date', 'بلا تاريخ استحقاق'],
};
/** Follow-up standings arrive as a sentence, some ending with an amount or a date. */
const standings: Array<[starts: string, ar: string]> = [
  ['Not contacted', 'لم يتم الاتصال'], ['Promised ', 'وعد بدفع '], ['Promise kept', 'وفى بالوعد'], ['Broke promise', 'أخلّ بالوعد'],
  ['No answer', 'لا رد'], ['Unreachable', 'تعذّر الوصول إليه'], ['Disputed', 'معترض على الدين'], ['Refused', 'رفض الدفع'],
  ['Call back', 'معاودة الاتصال'], ['Reminded', 'تم تذكيره'],
];
export const valueLabel = (value: string): [en: string, ar?: string] => {
  const known = valueLabels[value];
  if (known) return known;
  const standing = standings.find(([starts]) => value.startsWith(starts));
  return standing ? [value, standing[1].trim() + value.slice(standing[0].length).replace(/^(?=\$)/, ' ')] : [value.replaceAll('_', ' ')];
};

/** How cash moved, as the server names it: "Supplier payments · Cash (USD)". */
const methodArabic: Record<string, string> = {
  Cash: 'نقداً', Card: 'بطاقة', 'Bank transfer': 'تحويل مصرفي', Other: 'أخرى', Cheque: 'شيك', 'Cash (USD)': 'نقداً بالدولار',
  'Cash (LBP)': 'نقداً بالليرة', 'Not specified': 'غير محدد', 'Supplier payments': 'دفعات للموردين',
  'Cash refunds to customers': 'مبالغ نقدية مردودة للعملاء',
};
export const cashMethodArabic = (label: string) => label.split(' · ').map((part) => methodArabic[part] ?? part).join(' · ');
