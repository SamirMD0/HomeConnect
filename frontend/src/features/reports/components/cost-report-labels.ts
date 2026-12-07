/** Added cost/debt views keep the established English labels and readable Arabic. */
export const costReportArabic: Record<string, string> = {
  'Product': 'المنتج', 'SKU': 'رمز المنتج', 'Net units': 'صافي الوحدات',
  'Net sales (ex VAT)': 'صافي المبيعات دون الضريبة', 'Unit cost': 'تكلفة الوحدة',
  'Cost of goods': 'تكلفة البضاعة المباعة', 'Gross profit': 'الربح الإجمالي', 'Margin': 'هامش الربح',
  'Cost basis': 'أساس التكلفة', 'Margin %': 'هامش الربح ٪', 'Products without a cost': 'منتجات بلا تكلفة',
  'Branch / location': 'الفرع أو الموقع', 'On hand': 'المتوفر', 'Stock value (cost)': 'قيمة المخزون بالتكلفة',
  'Unit price': 'سعر الوحدة', 'Retail value': 'قيمة البيع', 'Potential profit': 'الربح المحتمل',
  'Products in stock': 'منتجات في المخزون', 'Units on hand': 'وحدات متوفرة',
  'In transit (outside on-hand)': 'بالطريق خارج المتوفر', 'In-transit value': 'قيمة البضاعة بالطريق',
  'Total inventory value': 'إجمالي قيمة المخزون', 'Customer': 'العميل', 'Phone': 'الهاتف',
  'Orders': 'الطلبات', 'Sales': 'المبيعات', 'Paid at sale': 'المدفوع عند البيع',
  'Owed at sale': 'المتبقي عند البيع', 'Owed now': 'المتبقي الآن', 'Share of sales': 'حصة المبيعات',
  'Last order': 'آخر طلب', 'Customers': 'العملاء',
};
export const isCostOrCurrentDebtView = (slice: string) => ['profit', 'inventory-valuation', 'sales-by-customer'].includes(slice);
