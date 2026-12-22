import {
  LayoutDashboard,
  Gauge,
  TrendingUp,
  Users,
  FileText,
  Settings,
  BookOpen,
  Wallet,
  Wrench,
  Package,
  PackageCheck,
  PackagePlus,
  Truck,
  Coins,
  Calculator,
  ScanLine,
  ShoppingCart,
  RotateCcw,
  Warehouse,
  LayoutTemplate,
  Receipt,
  ReceiptText,
  Landmark,
  Tag,
  FolderTree,
  ArrowLeftRight,
  PackageX,
  Barcode,
  FileCheck,
  Repeat,
  Building2,
  Smartphone,
  Printer,
  DatabaseBackup,
  Download,
  Stethoscope,
  SlidersHorizontal,
  UserCog,
  type LucideIcon,
} from 'lucide-react';
import type { BilingualText } from '../components/ui/BilingualLabel';

export type NavigationRole = 'ADMIN' | 'EMPLOYEE' | 'ACCOUNTANT';

export interface NavigationItem {
  key: string;
  label: BilingualText;
  path: string;
  icon: LucideIcon;
  /**
   * Shorter text shown in the sidebar row when the group heading already gives
   * the context (e.g. "Sales" under Dashboards). The full `label` stays the
   * accessible name and the page-jump search text, so it must remain unique.
   */
  shortLabel?: BilingualText;
  /** When set, item only shows for these roles. Omitted = visible to all. */
  requiresRole?: NavigationRole[];
  /** Also needs the super admin flag. */
  requiresSuperAdmin?: boolean;
}

export interface NavigationSection {
  id: string;
  /** Group label: the dropdown header, or the small heading of a flat section. */
  heading: BilingualText;
  /** Shown on the dropdown header and as the group button in the collapsed rail. */
  icon: LucideIcon;
  /** Flat sections render their items as plain links, with no dropdown. */
  flat?: boolean;
  items: NavigationItem[];
}

const ADMIN_ONLY: NavigationRole[] = ['ADMIN'];

/**
 * Single source of truth for the primary sidebar and the page jumper. Each
 * section is a dropdown group unless it is `flat`. Routing and role checks
 * are still resolved at render time so the layout has no way to accidentally
 * expose a hidden route.
 */
export const NAVIGATION: readonly NavigationSection[] = [
  {
    id: 'dashboards',
    heading: { en: 'Dashboards', ar: 'لوحات القيادة' },
    icon: LayoutDashboard,
    items: [
      { key: 'dashboard', label: { en: 'Overview', ar: 'نظرة عامة' }, path: '/', icon: Gauge },
      { key: 'dash-sales', label: { en: 'Sales Dashboard', ar: 'لوحة المبيعات' }, shortLabel: { en: 'Sales', ar: 'المبيعات' }, path: '/dashboards/sales', icon: TrendingUp },
      { key: 'dash-customers', label: { en: 'Customers Dashboard', ar: 'لوحة الزبائن' }, shortLabel: { en: 'Customers', ar: 'الزبائن' }, path: '/dashboards/customers', icon: Users },
      { key: 'dash-suppliers', label: { en: 'Suppliers Dashboard', ar: 'لوحة المورّدين' }, shortLabel: { en: 'Suppliers', ar: 'المورّدون' }, path: '/dashboards/suppliers', icon: Truck },
      { key: 'dash-inventory', label: { en: 'Inventory Dashboard', ar: 'لوحة المخزون' }, shortLabel: { en: 'Inventory', ar: 'المخزون' }, path: '/dashboards/inventory', icon: Warehouse },
      { key: 'dash-service', label: { en: 'After-Sales Dashboard', ar: 'لوحة ما بعد البيع' }, shortLabel: { en: 'After-Sales', ar: 'ما بعد البيع' }, path: '/dashboards/service', icon: Wrench },
    ],
  },
  {
    id: 'sales',
    heading: { en: 'Sales', ar: 'المبيعات' },
    icon: ShoppingCart,
    items: [
      { key: 'sales-orders', label: { en: 'Sales Orders', ar: 'طلبات البيع' }, path: '/sales-orders', icon: ShoppingCart },
      { key: 'returns', label: { en: 'Returns', ar: 'المرتجعات' }, path: '/sales-returns', icon: RotateCcw },
      { key: 'scanner', label: { en: 'Barcode Scanner', ar: 'الماسح' }, path: '/scanner', icon: ScanLine },
    ],
  },
  {
    // Accounts receivable: everything the customers owe us, in ERP terms.
    id: 'customers',
    heading: { en: 'Customers', ar: 'الزبائن' },
    icon: Users,
    items: [
      { key: 'customers', label: { en: 'Customers', ar: 'الزبائن' }, path: '/customers', icon: Users },
      { key: 'ledger', label: { en: 'Transactions', ar: 'الحركات' }, path: '/ledger', icon: BookOpen },
      { key: 'receivables', label: { en: 'Receivables', ar: 'الذمم' }, path: '/receivables', icon: Wallet },
      { key: 'prepaid', label: { en: 'Deposits', ar: 'العربون' }, path: '/prepaid', icon: Coins },
    ],
  },
  {
    // Accounts payable: what we owe our suppliers.
    id: 'suppliers',
    heading: { en: 'Suppliers', ar: 'المورّدون' },
    icon: Truck,
    items: [
      { key: 'suppliers', label: { en: 'Suppliers', ar: 'المورّدون' }, path: '/suppliers', icon: Truck },
      { key: 'supplier-ledger', label: { en: 'Bills & Payments', ar: 'الفواتير' }, path: '/supplier-ledger', icon: Receipt },
      { key: 'receiving', label: { en: 'Receiving', ar: 'استلام البضاعة' }, path: '/inventory/receiving', icon: PackageCheck },
    ],
  },
  {
    id: 'inventory',
    heading: { en: 'Inventory', ar: 'المخزون' },
    icon: Package,
    items: [
      { key: 'products', label: { en: 'Products', ar: 'المنتجات' }, path: '/products', icon: Package },
      { key: 'brands', label: { en: 'Brands', ar: 'الماركات' }, path: '/products/brands', icon: Tag },
      { key: 'categories', label: { en: 'Categories', ar: 'الفئات' }, path: '/products/categories', icon: FolderTree },
      { key: 'inventory', label: { en: 'Stock Levels', ar: 'كميات المخزون' }, path: '/inventory', icon: Warehouse },
      { key: 'transfers', label: { en: 'Transfers', ar: 'نقل البضاعة' }, path: '/inventory/transfers', icon: ArrowLeftRight },
      { key: 'stock-exceptions', label: { en: 'Stock Exceptions', ar: 'استثناءات المخزون' }, path: '/inventory/stock-exceptions', icon: PackageX },
      { key: 'place-stock', label: { en: 'Place Stock', ar: 'توزيع المخزون' }, path: '/inventory/place-stock', icon: PackagePlus },
      { key: 'pricing-presets', label: { en: 'Price Rules', ar: 'قواعد التسعير' }, path: '/pricing-presets', icon: Calculator },
      { key: 'labels', label: { en: 'Labels', ar: 'الملصقات' }, path: '/products/labels', icon: Barcode },
      { key: 'print-requests', label: { en: 'Phone Print Requests', ar: 'طلبات الطباعة من الهاتف' }, path: '/print-requests', icon: Printer },
    ],
  },
  {
    id: 'finance',
    heading: { en: 'Finance', ar: 'المالية' },
    icon: Landmark,
    items: [
      { key: 'treasury', label: { en: 'Funds box', ar: 'الصندوق' }, path: '/treasury', icon: Wallet },
      { key: 'expenses', label: { en: 'Expenses', ar: 'المصاريف' }, path: '/treasury/expenses', icon: ReceiptText },
      { key: 'cheques', label: { en: 'Cheques', ar: 'الشيكات' }, path: '/treasury/cheques', icon: FileCheck },
      { key: 'exchanges', label: { en: 'Currency Exchanges', ar: 'صرف العملات' }, path: '/treasury/exchanges', icon: Repeat },
      { key: 'accounting', label: { en: 'Accounting', ar: 'المحاسبة' }, path: '/accounting', icon: Landmark, requiresRole: ADMIN_ONLY },
    ],
  },
  {
    id: 'service',
    heading: { en: 'After-Sales', ar: 'خدمة ما بعد البيع' },
    icon: Wrench,
    items: [
      { key: 'service', label: { en: 'Repairs & Warranty', ar: 'الصيانة والكفالة' }, path: '/service', icon: Wrench },
    ],
  },
  {
    id: 'reports',
    heading: { en: 'Reports', ar: 'التقارير' },
    icon: FileText,
    flat: true,
    items: [
      { key: 'reports', label: { en: 'Reports', ar: 'التقارير' }, path: '/reports', icon: FileText },
    ],
  },
  {
    id: 'settings',
    heading: { en: 'Settings', ar: 'الإعدادات' },
    icon: Settings,
    items: [
      { key: 'settings-general', label: { en: 'General', ar: 'عام' }, path: '/settings/general', icon: SlidersHorizontal, requiresRole: ADMIN_ONLY },
      { key: 'settings-accounts', label: { en: 'Accounts', ar: 'الحسابات' }, path: '/settings/accounts', icon: UserCog, requiresRole: ADMIN_ONLY, requiresSuperAdmin: true },
      { key: 'settings-branches', label: { en: 'Branches', ar: 'الفروع' }, path: '/settings/branches', icon: Building2, requiresRole: ADMIN_ONLY },
      { key: 'pricing-cards', label: { en: 'Price Cards', ar: 'بطاقات الأسعار' }, path: '/pricing-cards', icon: LayoutTemplate, requiresRole: ADMIN_ONLY },
      { key: 'settings-sync', label: { en: 'Phone Sync', ar: 'مزامنة الهاتف' }, path: '/settings/sync', icon: Smartphone, requiresRole: ADMIN_ONLY },
      { key: 'settings-backup', label: { en: 'Backup & Maintenance', ar: 'النسخ والصيانة' }, shortLabel: { en: 'Backup', ar: 'النسخ الاحتياطي' }, path: '/settings/backup', icon: DatabaseBackup, requiresRole: ADMIN_ONLY },
      { key: 'settings-updates', label: { en: 'Updates', ar: 'التحديثات' }, path: '/settings/updates', icon: Download },
      { key: 'settings-diagnostics', label: { en: 'Diagnostics', ar: 'التشخيص' }, path: '/settings/diagnostics', icon: Stethoscope, requiresRole: ADMIN_ONLY },
    ],
  },
] as const;

export function isItemVisible(item: NavigationItem, role: NavigationRole | undefined, isSuperAdmin = false): boolean {
  if (item.requiresSuperAdmin && !isSuperAdmin) return false;
  if (!item.requiresRole) return true;
  if (!role) return false;
  return item.requiresRole.includes(role);
}

export function isPathActive(itemPath: string, currentPath: string): boolean {
  if (itemPath === '/') return currentPath === '/';
  return currentPath === itemPath || currentPath.startsWith(`${itemPath}/`);
}

export function findActiveItem(currentPath: string, role: NavigationRole | undefined, isSuperAdmin = false): NavigationItem | undefined {
  const visible = NAVIGATION.flatMap((section) => section.items.filter((item) => isItemVisible(item, role, isSuperAdmin)));
  // Prefer the deepest-matching path so /products/123 wins over /
  return visible
    .filter((item) => isPathActive(item.path, currentPath))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

export function findActiveSection(currentPath: string, role: NavigationRole | undefined, isSuperAdmin = false): NavigationSection | undefined {
  const active = findActiveItem(currentPath, role, isSuperAdmin);
  if (!active) return undefined;
  return NAVIGATION.find((section) => section.items.includes(active));
}
