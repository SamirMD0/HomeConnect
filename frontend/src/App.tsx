import React, { lazy, Suspense } from 'react';
import { HashRouter as Router, Routes, Route, Navigate, useParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './context/AuthContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { Login } from './pages/Login';
import { RolloutGuard } from './features/pricing-card/components/RolloutGuard';
import { ErrorBoundary } from './components/ErrorBoundary';
import { UpdateBusyProvider } from './features/updates/UpdateBusyContext';

// Load business screens when visited so login does not wait for every report,
// chart, editor and print renderer to be transformed by the dev server.
const DashboardLayout = lazy(() =>
  import('./layouts/DashboardLayout').then((m) => ({ default: m.DashboardLayout }))
);
const Setup = lazy(() => import('./pages/Setup').then((m) => ({ default: m.Setup })));
const CustomersListPage = lazy(() =>
  import('./pages/customers/CustomersListPage').then((m) => ({ default: m.CustomersListPage }))
);
const CustomerProfilePage = lazy(() =>
  import('./pages/customers/CustomerProfilePage').then((m) => ({ default: m.CustomerProfilePage }))
);
const DashboardPage = lazy(() =>
  import('./features/dashboard/pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const SalesDashboardPage = lazy(() =>
  import('./features/dashboard/pages/ModuleDashboardPages').then((m) => ({ default: m.SalesDashboardPage }))
);
const CustomersDashboardPage = lazy(() =>
  import('./features/dashboard/pages/ModuleDashboardPages').then((m) => ({ default: m.CustomersDashboardPage }))
);
const SuppliersDashboardPage = lazy(() =>
  import('./features/dashboard/pages/ModuleDashboardPages').then((m) => ({ default: m.SuppliersDashboardPage }))
);
const InventoryDashboardPage = lazy(() =>
  import('./features/dashboard/pages/ModuleDashboardPages').then((m) => ({ default: m.InventoryDashboardPage }))
);
const ServiceDashboardPage = lazy(() =>
  import('./features/dashboard/pages/ModuleDashboardPages').then((m) => ({ default: m.ServiceDashboardPage }))
);
const LedgerPage = lazy(() =>
  import('./pages/LedgerPage').then((m) => ({ default: m.LedgerPage }))
);
const AccountsReceivablePage = lazy(() =>
  import('./pages/AccountsReceivablePage').then((m) => ({ default: m.AccountsReceivablePage }))
);
const DepositsPage = lazy(() =>
  import('./pages/DepositsPage').then((m) => ({ default: m.DepositsPage }))
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
const ReportDetailPage = lazy(() =>
  import('./pages/ReportDetailPage').then((m) => ({ default: m.ReportDetailPage }))
);
const SettingsSectionPage = lazy(() =>
  import('./pages/settings/SettingsSectionPage').then((m) => ({ default: m.SettingsSectionPage }))
);
const SettingsIndexRedirect = lazy(() =>
  import('./pages/settings/SettingsSectionPage').then((m) => ({ default: m.SettingsIndexRedirect }))
);
const PrintRequestDetail = lazy(() =>
  import('./features/print-jobs/PrintRequestDetail').then((m) => ({ default: m.PrintRequestDetail }))
);
const PhonePrintRequestsPage = lazy(() =>
  import('./pages/print-jobs/PhonePrintRequestsPage').then((m) => ({ default: m.PhonePrintRequestsPage }))
);
const PricingCardsPage = lazy(() =>
  import('./pages/pricing-cards/PricingCardsPage').then((m) => ({ default: m.PricingCardsPage }))
);
const ShopProfileSettingsPage = lazy(() =>
  import('./pages/pricing-cards/ShopProfileSettingsPage').then((m) => ({
    default: m.ShopProfileSettingsPage,
  }))
);
const FeatureIconsPage = lazy(() =>
  import('./pages/pricing-cards/FeatureIconsPage').then((m) => ({ default: m.FeatureIconsPage }))
);
const BrandLogosPage = lazy(() =>
  import('./pages/pricing-cards/BrandLogosPage').then((m) => ({ default: m.BrandLogosPage }))
);
const PricingCardTemplatesPage = lazy(() =>
  import('./pages/pricing-cards/PricingCardTemplatesPage').then((m) => ({
    default: m.PricingCardTemplatesPage,
  }))
);
const PricingCardTemplateAssignmentsPage = lazy(() =>
  import('./pages/pricing-cards/PricingCardTemplateAssignmentsPage').then((m) => ({
    default: m.PricingCardTemplateAssignmentsPage,
  }))
);
const PricingCardTemplateEditorPage = lazy(() =>
  import('./pages/pricing-cards/PricingCardTemplateEditorPage').then((m) => ({
    default: m.PricingCardTemplateEditorPage,
  }))
);
const ServiceJobsPage = lazy(() =>
  import('./pages/service/ServiceJobsPage').then((m) => ({ default: m.ServiceJobsPage }))
);
const ServiceJobDetailsPage = lazy(() =>
  import('./pages/service/ServiceJobDetailsPage').then((m) => ({
    default: m.ServiceJobDetailsPage,
  }))
);
const NewServiceJobPage = lazy(() =>
  import('./pages/service/NewServiceJobPage').then((m) => ({ default: m.NewServiceJobPage }))
);
const EditServiceJobPage = lazy(() =>
  import('./pages/service/EditServiceJobPage').then((m) => ({ default: m.EditServiceJobPage }))
);
const ServiceJobStatusPage = lazy(() =>
  import('./pages/service/ServiceJobStatusPage').then((m) => ({ default: m.ServiceJobStatusPage }))
);
const ProductLabelPage = lazy(() =>
  import('./pages/products/ProductLabelPage').then((m) => ({ default: m.ProductLabelPage }))
);
const ProductsPage = lazy(() =>
  import('./pages/products/ProductsPage').then((m) => ({ default: m.ProductsPage }))
);
const BrandsPage = lazy(() =>
  import('./pages/products/BrandsPage').then((m) => ({ default: m.BrandsPage }))
);
const ScannerHubPage = lazy(() =>
  import('./pages/scanner/ScannerHubPage').then((m) => ({ default: m.ScannerHubPage }))
);
const ProductLabelsPage = lazy(() =>
  import('./pages/products/ProductLabelsPage').then((m) => ({ default: m.ProductLabelsPage }))
);
const ProductPricingCardPage = lazy(() =>
  import('./pages/products/ProductPricingCardPage').then((m) => ({
    default: m.ProductPricingCardPage,
  }))
);
const ProductPricingCardsPage = lazy(() =>
  import('./pages/products/ProductPricingCardsPage').then((m) => ({
    default: m.ProductPricingCardsPage,
  }))
);
const SuppliersPage = lazy(() =>
  import('./pages/suppliers/SuppliersPage').then((m) => ({ default: m.SuppliersPage }))
);
const SupplierProfilePage = lazy(() =>
  import('./pages/suppliers/SupplierProfilePage').then((m) => ({ default: m.SupplierProfilePage }))
);
const SupplierStatementPage = lazy(() =>
  import('./pages/suppliers/SupplierStatementPage').then((m) => ({
    default: m.SupplierStatementPage,
  }))
);
const SupplierLedgerPage = lazy(() =>
  import('./pages/suppliers/SupplierLedgerPage').then((m) => ({ default: m.SupplierLedgerPage }))
);
const PricingPresetsPage = lazy(() =>
  import('./pages/pricing/PricingPresetsPage').then((m) => ({ default: m.PricingPresetsPage }))
);
const SalesOrdersPage = lazy(() =>
  import('./pages/sales-orders/SalesOrdersPage').then((m) => ({ default: m.SalesOrdersPage }))
);
const NewSalePage = lazy(() =>
  import('./pages/sales-orders/NewSalePage').then((m) => ({ default: m.NewSalePage }))
);
const SalesOrderDetailsPage = lazy(() =>
  import('./pages/sales-orders/SalesOrderDetailsPage').then((m) => ({
    default: m.SalesOrderDetailsPage,
  }))
);
const PlaceStockPage = lazy(() =>
  import('./pages/inventory/PlaceStockPage').then((m) => ({ default: m.PlaceStockPage }))
);
const StockTransfersPage = lazy(() =>
  import('./pages/inventory/StockTransfersPage').then((m) => ({ default: m.StockTransfersPage }))
);
const NewStockTransferPage = lazy(() =>
  import('./pages/inventory/StockTransfersPage').then((m) => ({ default: m.NewStockTransferPage }))
);
const StockTransferDetailPage = lazy(() =>
  import('./pages/inventory/StockTransfersPage').then((m) => ({
    default: m.StockTransferDetailPage,
  }))
);
const StockExceptionsPage = lazy(() =>
  import('./pages/inventory/StockExceptionsPage').then((m) => ({ default: m.StockExceptionsPage }))
);
const WarehousesPage = lazy(() =>
  import('./pages/inventory/WarehousesPage').then((m) => ({ default: m.WarehousesPage }))
);
const MoveStockPage = lazy(() =>
  import('./pages/inventory/MoveStockPage').then((m) => ({ default: m.MoveStockPage }))
);
const WarehouseDetailPage = lazy(() =>
  import('./pages/inventory/WarehousesPage').then((m) => ({ default: m.WarehouseDetailPage }))
);
const InventoryPage = lazy(() =>
  import('./pages/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage }))
);
const InventoryOnboardingPage = lazy(() =>
  import('./pages/inventory/InventoryOnboardingPage').then((m) => ({
    default: m.InventoryOnboardingPage,
  }))
);
const SupplierReceivingListPage = lazy(() =>
  import('./features/inventory/receiving/pages/SupplierReceivingListPage').then((m) => ({
    default: m.SupplierReceivingListPage,
  }))
);
const NewSupplierReceivingPage = lazy(() =>
  import('./features/inventory/receiving/pages/NewSupplierReceivingPage').then((m) => ({
    default: m.NewSupplierReceivingPage,
  }))
);
const SupplierReceivingDetailPage = lazy(() =>
  import('./features/inventory/receiving/pages/SupplierReceivingDetailPage').then((m) => ({
    default: m.SupplierReceivingDetailPage,
  }))
);
const CustomerStatementPage = lazy(() =>
  import('./pages/customers/CustomerStatementPage').then((m) => ({
    default: m.CustomerStatementPage,
  }))
);
const CategoriesPage = lazy(() =>
  import('./pages/products/CategoriesPage').then((m) => ({ default: m.CategoriesPage }))
);
const SalesInvoicePage = lazy(() =>
  import('./pages/sales-orders/SalesInvoicePage').then((m) => ({ default: m.SalesInvoicePage }))
);
const ReturnApprovalsPage = lazy(() =>
  import('./pages/sales-orders/ReturnApprovalsPage').then((m) => ({
    default: m.ReturnApprovalsPage,
  }))
);
const SalesReturnPage = lazy(() =>
  import('./pages/sales-orders/SalesReturnPage').then((m) => ({ default: m.SalesReturnPage }))
);
const PaymentReceiptPage = lazy(() =>
  import('./pages/PaymentReceiptPage').then((m) => ({ default: m.PaymentReceiptPage }))
);
const TreasuryPage = lazy(() =>
  import('./pages/TreasuryPage').then((m) => ({ default: m.TreasuryPage }))
);
const AccountingPage = lazy(() =>
  import('./features/accounting/AccountingPage').then((m) => ({ default: m.AccountingPage }))
);
const ExpensesPage = lazy(() =>
  import('./features/treasury/ExpensesPage').then((m) => ({ default: m.ExpensesPage }))
);
const ChequesPage = lazy(() =>
  import('./features/treasury/ChequesPage').then((m) => ({ default: m.ChequesPage }))
);
const CurrencyExchangesPage = lazy(() =>
  import('./features/treasury/CurrencyExchangesPage').then((m) => ({
    default: m.CurrencyExchangesPage,
  }))
);
const ExpenseNewPage = lazy(() =>
  import('./features/treasury/ExpenseNewPage').then((m) => ({ default: m.ExpenseNewPage }))
);
const ExpenseCategoriesPage = lazy(() =>
  import('./features/treasury/ExpenseCategoriesPage').then((m) => ({ default: m.ExpenseCategoriesPage }))
);
const ExpenseDetailPage = lazy(() =>
  import('./features/treasury/ExpenseDetailPage').then((m) => ({ default: m.ExpenseDetailPage }))
);
const ChequeNewPage = lazy(() =>
  import('./features/treasury/ChequeNewPage').then((m) => ({ default: m.ChequeNewPage }))
);
const ChequeDetailPage = lazy(() =>
  import('./features/treasury/ChequeDetailPage').then((m) => ({ default: m.ChequeDetailPage }))
);
const ExchangeNewPage = lazy(() =>
  import('./features/treasury/ExchangeNewPage').then((m) => ({ default: m.ExchangeNewPage }))
);
const ExchangeDetailPage = lazy(() =>
  import('./features/treasury/ExchangeDetailPage').then((m) => ({ default: m.ExchangeDetailPage }))
);
const TreasuryVoucherPage = lazy(() =>
  import('./pages/TreasuryVoucherPage').then((m) => ({ default: m.TreasuryVoucherPage }))
);

const queryClient = new QueryClient();

/** Old template editor links carried the id in the path, so it has to survive the redirect. */
const LegacyTemplateEditorRedirect: React.FC = () => {
  const { templateId } = useParams();
  return <Navigate to={`/pricing-cards/templates/${templateId}`} replace />;
};

const App: React.FC = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <Toaster position="top-right" />
      <Router>
        <AuthProvider>
          <ErrorBoundary>
            <UpdateBusyProvider>
              <Suspense
                fallback={
                  <div
                    role="status"
                    className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-600"
                  >
                    Loading page…
                  </div>
                }
              >
                <Routes>
                  {/* Public/Auth Routes */}
                  <Route path="/login" element={<Login />} />
                  <Route path="/setup" element={<Setup />} />

                  {/* Protected Dashboard Routes */}
                  <Route
                    path="/"
                    element={
                      <ProtectedRoute>
                        <ErrorBoundary>
                          <DashboardLayout />
                        </ErrorBoundary>
                      </ProtectedRoute>
                    }
                  >
                    <Route index element={<DashboardPage />} />
                    <Route path="dashboards" element={<Navigate to="/" replace />} />
                    <Route path="dashboards/sales" element={<SalesDashboardPage />} />
                    <Route path="dashboards/customers" element={<CustomersDashboardPage />} />
                    <Route path="dashboards/suppliers" element={<SuppliersDashboardPage />} />
                    <Route path="dashboards/inventory" element={<InventoryDashboardPage />} />
                    <Route path="dashboards/service" element={<ServiceDashboardPage />} />
                    <Route path="customers" element={<CustomersListPage />} />
                    <Route path="customers/:id" element={<CustomerProfilePage />} />
                    <Route path="customers/:id/statement" element={<CustomerStatementPage />} />
                    <Route path="ledger" element={<LedgerPage />} />
                    <Route path="receivables" element={<AccountsReceivablePage />} />
                    <Route path="prepaid" element={<DepositsPage />} />
                    <Route path="service" element={<ServiceJobsPage />} />
                    <Route path="service/new" element={<NewServiceJobPage />} />
                    <Route path="service/:id" element={<ServiceJobDetailsPage />} />
                    <Route path="service/:id/edit" element={<EditServiceJobPage />} />
                    <Route path="service/:id/status" element={<ServiceJobStatusPage />} />
                    <Route path="sales-orders" element={<SalesOrdersPage />} />
                    <Route path="sales-orders/new" element={<NewSalePage />} />
                    <Route path="sales-orders/:id" element={<SalesOrderDetailsPage />} />
                    <Route path="sales-orders/:id/invoice" element={<SalesInvoicePage />} />
                    <Route path="sales-returns" element={<ReturnApprovalsPage />} />
                    <Route path="print-requests" element={<PhonePrintRequestsPage />} />
                    <Route path="print-requests/:jobId" element={<PrintRequestDetail />} />
                    <Route path="sales-returns/:returnId" element={<SalesReturnPage />} />
                    <Route path="payments/:paymentId/receipt" element={<PaymentReceiptPage />} />
                    <Route
                      path="accounting/*"
                      element={
                        <ProtectedRoute allowedRoles={['ADMIN']}>
                          <AccountingPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="treasury" element={<TreasuryPage />} />
                    <Route path="treasury/expenses" element={<ExpensesPage />} />
                    <Route path="treasury/cheques" element={<ChequesPage />} />
                    <Route path="treasury/exchanges" element={<CurrencyExchangesPage />} />
                    <Route path="treasury/expenses/new" element={<ExpenseNewPage />} />
                    <Route path="treasury/expenses/categories" element={<ExpenseCategoriesPage />} />
                    <Route path="treasury/expenses/:expenseId" element={<ExpenseDetailPage />} />
                    <Route path="treasury/cheques/new" element={<ChequeNewPage />} />
                    <Route path="treasury/cheques/:chequeId" element={<ChequeDetailPage />} />
                    <Route path="treasury/exchanges/new" element={<ExchangeNewPage />} />
                    <Route path="treasury/exchanges/:exchangeId" element={<ExchangeDetailPage />} />
                    <Route
                      path="treasury/vouchers/:voucherId/print"
                      element={<TreasuryVoucherPage />}
                    />
                    <Route path="products" element={<ProductsPage />} />
                    <Route path="products/brands" element={<BrandsPage />} />
                    <Route path="products/categories" element={<CategoriesPage />} />
                    <Route path="inventory" element={<InventoryPage />} />
                    <Route path="inventory/place-stock" element={<PlaceStockPage />} />
                    <Route path="inventory/warehouses" element={<WarehousesPage />} />
                    <Route path="inventory/warehouses/move" element={<MoveStockPage />} />
                    <Route path="inventory/warehouses/:warehouseId" element={<WarehouseDetailPage />} />
                    <Route path="inventory/transfers" element={<StockTransfersPage />} />
                    <Route path="inventory/stock-exceptions" element={<StockExceptionsPage />} />
                    <Route path="inventory/transfers/new" element={<NewStockTransferPage />} />
                    <Route
                      path="inventory/transfers/:transferId"
                      element={<StockTransferDetailPage />}
                    />
                    <Route
                      path="inventory/onboarding"
                      element={
                        <ProtectedRoute allowedRoles={['ADMIN']}>
                          <InventoryOnboardingPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route path="inventory/receiving" element={<SupplierReceivingListPage />} />
                    <Route path="inventory/receiving/new" element={<NewSupplierReceivingPage />} />
                    <Route
                      path="inventory/receiving/:receivingId"
                      element={<SupplierReceivingDetailPage />}
                    />
                    <Route path="scanner" element={<ScannerHubPage />} />
                    <Route path="pricing-presets" element={<PricingPresetsPage />} />
                    <Route
                      path="products/labels"
                      element={
                        <RolloutGuard
                          surface="legacy"
                          fallback={({ search }) => `/products/pricing-cards${search}`}
                        >
                          <ProductLabelsPage />
                        </RolloutGuard>
                      }
                    />
                    <Route
                      path="products/pricing-cards"
                      element={
                        <RolloutGuard
                          surface="pricing-card"
                          fallback={({ search }) => `/products/labels${search}`}
                        >
                          <ProductPricingCardsPage />
                        </RolloutGuard>
                      }
                    />
                    <Route
                      path="products/:id/label"
                      element={
                        <RolloutGuard
                          surface="legacy"
                          fallback={({ params }) => `/products/${params.id}/pricing-card`}
                        >
                          <ProductLabelPage />
                        </RolloutGuard>
                      }
                    />
                    <Route
                      path="products/:id/pricing-card"
                      element={
                        <RolloutGuard
                          surface="pricing-card"
                          fallback={({ params }) => `/products/${params.id}/label`}
                        >
                          <ProductPricingCardPage />
                        </RolloutGuard>
                      }
                    />
                    <Route path="suppliers" element={<SuppliersPage />} />
                    <Route path="suppliers/:id" element={<SupplierProfilePage />} />
                    <Route path="suppliers/:id/statement" element={<SupplierStatementPage />} />
                    <Route path="supplier-ledger" element={<SupplierLedgerPage />} />
                    <Route path="reports" element={<ReportsPage />} />
                    <Route path="reports/:reportId" element={<ReportDetailPage />} />
                    <Route path="settings" element={<SettingsIndexRedirect />} />
                    {/* Static settings/pricing-cards/* redirects below outrank this param route. */}
                    <Route path="settings/:sectionId" element={<SettingsSectionPage />} />
                    {/* Pricing cards is its own admin-only section. */}
                    <Route
                      path="pricing-cards"
                      element={
                        <ProtectedRoute allowedRoles={['ADMIN']}>
                          <PricingCardsPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="pricing-cards/shop-profile"
                      element={
                        <ProtectedRoute allowedRoles={['ADMIN']}>
                          <ShopProfileSettingsPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="pricing-cards/feature-icons"
                      element={
                        <ProtectedRoute allowedRoles={['ADMIN']}>
                          <FeatureIconsPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="pricing-cards/brand-logos"
                      element={
                        <ProtectedRoute allowedRoles={['ADMIN']}>
                          <BrandLogosPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="pricing-cards/templates"
                      element={
                        <ProtectedRoute allowedRoles={['ADMIN']}>
                          <PricingCardTemplatesPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="pricing-cards/templates/assignments"
                      element={
                        <ProtectedRoute allowedRoles={['ADMIN']}>
                          <PricingCardTemplateAssignmentsPage />
                        </ProtectedRoute>
                      }
                    />
                    <Route
                      path="pricing-cards/templates/:templateId"
                      element={
                        <ProtectedRoute allowedRoles={['ADMIN']}>
                          <PricingCardTemplateEditorPage />
                        </ProtectedRoute>
                      }
                    />

                    {/* These lived under Settings until v2.1.0; keep old links working. */}
                    <Route
                      path="settings/pricing-cards"
                      element={<Navigate to="/pricing-cards/templates" replace />}
                    />
                    <Route
                      path="settings/pricing-cards/shop-profile"
                      element={<Navigate to="/pricing-cards/shop-profile" replace />}
                    />
                    <Route
                      path="settings/pricing-cards/feature-icons"
                      element={<Navigate to="/pricing-cards/feature-icons" replace />}
                    />
                    <Route
                      path="settings/pricing-cards/brand-logos"
                      element={<Navigate to="/pricing-cards/brand-logos" replace />}
                    />
                    <Route
                      path="settings/pricing-cards/templates/:templateId"
                      element={<LegacyTemplateEditorRedirect />}
                    />
                  </Route>

                  {/* Fallback */}
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
            </UpdateBusyProvider>
          </ErrorBoundary>
        </AuthProvider>
      </Router>
    </QueryClientProvider>
  );
};

export default App;
