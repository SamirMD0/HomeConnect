/**
 * Arabic wording for report screens. Reports read "English / Arabic", except the
 * product and inventory reports, which are English only. Arabic is always kept
 * in its own element or after a slash, never mixed into a figure.
 */
import { costReportArabic } from './components/cost-report-labels';

/** For filters, buttons and messages: one string, or English alone. */
export const both = (en: string, ar: string, englishOnly = false) => (englishOnly ? en : `${en} / ${ar}`);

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
