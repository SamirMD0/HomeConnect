import { collectionsRoutes } from './features/financial/collections/collections.routes';
import { customerImportRoutes } from './features/customers/customer-import.routes';
import { customerMergeRoutes } from './features/customers/customer-merge.routes';
import { branchScopeMiddleware } from './middleware/branch-scope.middleware';
import { treasuryRoutes } from './features/treasury/treasury.routes';
import { accountingRoutes } from './features/accounting/accounting.routes';
import { customerParentGuard, supplierParentGuard, recordScopeGuard } from './middleware/branch-parent.middleware';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { errorHandler } from './middleware/error.middleware';
import { requestLogger } from './middleware/logger.middleware';
import { prisma } from './lib/prisma';
import { authRoutes } from './routes/auth.routes';
import { usersRoutes } from './routes/users.routes';
import { branchesRoutes } from './features/branches/branches.routes';
import customersRoutes from './routes/customers.routes';
import { dashboardRoutes } from './routes/dashboard.routes';
import { requireAuth } from './middleware/auth.middleware';
import { customerDebtsRoutes, debtsRoutes } from './features/financial/debts/debts.routes';
import { customerFinancialSummaryRoutes } from './features/financial/customer-summary/customer-financial-summary.routes';
import { customerStatementRoutes } from './features/financial/customer-statement/customer-statement.routes';
import {
  customerInstallmentPlansRoutes,
  installmentPlansRoutes,
} from './features/financial/installment-plans/installment-plans.routes';
import { financialLedgerRoutes } from './features/financial/ledger/financial-ledger.routes';
import { receivablesRoutes } from './features/financial/receivables/receivables.routes';
import { prepaidRoutes } from './features/financial/prepaid/prepaid.routes';
import { correctionsRoutes, customerCorrectionsRoutes } from './features/financial/corrections/corrections.routes';
import { paymentsRoutes } from './features/financial/payments/payments.routes';
import { exchangeRatesRoutes } from './features/financial/exchange-rates/exchange-rates.routes';
import { taxSettingsRoutes } from './features/tax/tax-settings.routes';
import { monthlyDebtsRoutes } from './features/reports/monthly-debts/monthly-debts.routes';
import { monthlyReviewRoutes } from './features/reports/monthly-review/monthly-review.routes';
import { reportRowsRoutes } from './features/reports/rows/report-rows.routes';
import { analysisRoutes } from './features/reports/analysis/analysis.routes';
import { backupRoutes } from './features/backup/backup.routes';
import { blockWritesDuringRestore } from './features/backup/backup.middleware';
import { diagnosticsRoutes } from './features/diagnostics/diagnostics.routes';
import { preflightRoutes } from './features/preflight/preflight.routes';
import { maintenanceRoutes } from './features/maintenance/maintenance.routes';
import { productsRoutes } from './features/service/products/products.routes';
import { categoriesRoutes } from './features/categories/categories.routes';
import { customerServiceJobsRoutes, serviceJobsRoutes } from './features/service/service-jobs/service-jobs.routes';
import { customerSalesOrdersRoutes, salesOrdersRoutes, salesReturnsRoutes } from './features/sales';
import { supplierLedgerRoutes, supplierPurchasesGlobalRoutes, supplierPurchasesRoutes, supplierReceiptsRoutes, supplierBillsRoutes, supplierBillsGlobalRoutes, suppliersRoutes, supplierTransactionsGlobalRoutes, supplierTransactionsRoutes } from './features/suppliers';
import { pricingCalculatorRoutes, pricingPresetsRoutes } from './features/pricing';
import { systemRoutes, clientCompatRoutes } from './features/system/system.routes';
import { scannerRoutes } from './features/scanner/scanner.routes';
import { inventoryRoutes } from './features/inventory/inventory.routes';
import { businessSettingsRoutes } from './features/documents/business-settings.routes';
import { shopProfileRoutes } from './features/shop/shop-profile.routes';
import { brandLogoRoutes } from './features/brand-logo/brand-logo.routes';
import { featureIconRoutes } from './features/pricing-card/feature-icon/feature-icon.routes';
import { pricingCardTemplateRoutes } from './features/pricing-card/template/template.routes';
import { printJobsRoutes } from './features/print-jobs/print-jobs.routes';
import { notificationsRoutes } from './features/notifications/notifications.routes';
import { printSnapshotRoutes } from './features/pricing-card/print-snapshot/print-snapshot.routes';
import { syncRoutes } from './features/sync/sync.routes';

export const app = express();

const configuredOrigins = [
  process.env.FRONTEND_URL,
  ...(process.env.CORS_ORIGINS?.split(',') || []),
  'http://localhost:3002',
  'http://127.0.0.1:3002',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
].filter((origin): origin is string => Boolean(origin));

// Middleware
app.use(helmet());
app.use(cors({
  origin: configuredOrigins,
  credentials: true,
}));
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(requestLogger);
app.use(blockWritesDuringRestore);

// Health check
app.get('/api/v1/health', async (_req, res) => {
  try {
    // Verify DB connection
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      success: true,
      data: { status: 'healthy', database: 'connected' },
      meta: { timestamp: new Date().toISOString() }
    });
  } catch {
    res.status(503).json({
      success: false,
      error: {
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database connection failed. Confirm local PostgreSQL is running.',
      },
      meta: { timestamp: new Date().toISOString() }
    });
  }
});

// API Routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', requireAuth, usersRoutes);
app.use('/api/v1/branches', requireAuth, branchesRoutes);
app.use('/api/v1/sync', requireAuth, syncRoutes);
// Resolve scope once, before every router sharing these prefixes.
app.use('/api/v1/customers/imports', requireAuth, customerImportRoutes);
app.use('/api/v1/customers/merges', requireAuth, branchScopeMiddleware, customerMergeRoutes);
app.use('/api/v1/customers', requireAuth, branchScopeMiddleware, customerParentGuard);
app.use('/api/v1/suppliers', requireAuth, branchScopeMiddleware, supplierParentGuard);
app.use('/api/v1/customers', requireAuth, customerDebtsRoutes);
app.use('/api/v1/customers', requireAuth, customerInstallmentPlansRoutes);
app.use('/api/v1/customers', requireAuth, customerFinancialSummaryRoutes);
app.use('/api/v1/customers', requireAuth, customerStatementRoutes);
app.use('/api/v1/customers', requireAuth, customerCorrectionsRoutes);
app.use('/api/v1/customers', requireAuth, customerServiceJobsRoutes);
app.use('/api/v1/customers', requireAuth, customerSalesOrdersRoutes);
app.use('/api/v1/customers', requireAuth, customersRoutes);
app.use('/api/v1/debts', requireAuth, branchScopeMiddleware, recordScopeGuard('debt'), debtsRoutes);
app.use('/api/v1/installment-plans', requireAuth, branchScopeMiddleware, recordScopeGuard('installmentPlan'), installmentPlansRoutes);
app.use('/api/v1/payments', requireAuth, branchScopeMiddleware, recordScopeGuard('payment'), paymentsRoutes);
app.use('/api/v1/admin/exchange-rates', requireAuth, exchangeRatesRoutes);
app.use('/api/v1/admin/tax-settings', requireAuth, taxSettingsRoutes);
app.use('/api/v1/financial-ledger', requireAuth, branchScopeMiddleware, financialLedgerRoutes);
app.use('/api/v1/collections', requireAuth, branchScopeMiddleware, collectionsRoutes);
app.use('/api/v1/receivables', requireAuth, branchScopeMiddleware, receivablesRoutes);
app.use('/api/v1/prepaid-purchases', requireAuth, branchScopeMiddleware, recordScopeGuard('prepaid'), prepaidRoutes);
app.use('/api/v1/products', requireAuth, productsRoutes);
app.use('/api/v1/categories', requireAuth, categoriesRoutes);
app.use('/api/v1/inventory', requireAuth, inventoryRoutes);
app.use('/api/v1/service-jobs', requireAuth, branchScopeMiddleware, recordScopeGuard('serviceJob'), serviceJobsRoutes);
app.use('/api/v1/sales-orders', requireAuth, branchScopeMiddleware, recordScopeGuard('salesOrder'), salesOrdersRoutes);
app.use('/api/v1/sales-returns', requireAuth, branchScopeMiddleware, recordScopeGuard('salesReturn'), salesReturnsRoutes);
app.use('/api/v1/suppliers', requireAuth, supplierTransactionsRoutes);
app.use('/api/v1/suppliers', requireAuth, supplierPurchasesRoutes);
app.use('/api/v1/suppliers', requireAuth, supplierBillsRoutes);
app.use('/api/v1/supplier-bills', requireAuth, branchScopeMiddleware, supplierBillsGlobalRoutes);
app.use('/api/v1/suppliers', requireAuth, suppliersRoutes);
app.use('/api/v1/supplier-transactions', requireAuth, branchScopeMiddleware, recordScopeGuard('supplierTransaction'), supplierTransactionsGlobalRoutes);
app.use('/api/v1/supplier-purchases', requireAuth, branchScopeMiddleware, supplierReceiptsRoutes);
app.use('/api/v1/supplier-purchases', requireAuth, recordScopeGuard('supplierPurchase'));
app.use('/api/v1/supplier-purchases', requireAuth, supplierPurchasesGlobalRoutes);
app.use('/api/v1/supplier-ledger', requireAuth, branchScopeMiddleware, supplierLedgerRoutes);
app.use('/api/v1/pricing-presets', requireAuth, pricingPresetsRoutes);
app.use('/api/v1/pricing', requireAuth, pricingCalculatorRoutes);
app.use('/api/v1/shop-profile', requireAuth, shopProfileRoutes);
app.use('/api/v1/brand-logos', requireAuth, brandLogoRoutes);
app.use('/api/v1/pricing-card-feature-icons', requireAuth, featureIconRoutes);
app.use('/api/v1/pricing-card-templates', requireAuth, pricingCardTemplateRoutes);
app.use('/api/v1/pricing-card-prints', requireAuth, printSnapshotRoutes);
app.use('/api/v1/print-jobs', requireAuth, branchScopeMiddleware, printJobsRoutes);
app.use('/api/v1/notifications', requireAuth, notificationsRoutes);
app.use('/api/v1/corrections', requireAuth, branchScopeMiddleware, correctionsRoutes);
app.use('/api/v1/reports', requireAuth, branchScopeMiddleware, monthlyDebtsRoutes);
app.use('/api/v1/reports', requireAuth, branchScopeMiddleware, monthlyReviewRoutes);
app.use('/api/v1/reports', requireAuth, branchScopeMiddleware, reportRowsRoutes);
app.use('/api/v1/reports', requireAuth, branchScopeMiddleware, analysisRoutes);
if (process.env.HOSTED_MODE !== 'true') {
  app.use('/api/v1/admin/backups', requireAuth, backupRoutes);
  // The books live on the shop PC only; the hosted relay never serves them.
  app.use('/api/v1/accounting', requireAuth, accountingRoutes);
}
app.use('/api/v1/admin/diagnostics', requireAuth, diagnosticsRoutes);
app.use('/api/v1/admin/preflight', requireAuth, preflightRoutes);
app.use('/api/v1/admin/maintenance', requireAuth, maintenanceRoutes);
app.use('/api/v1/system/client-compat', clientCompatRoutes);
app.use('/api/v1/system', requireAuth, systemRoutes);
app.use('/api/v1/scanner', requireAuth, scannerRoutes);
app.use('/api/v1/business-settings', requireAuth, businessSettingsRoutes);
app.use('/api/v1/dashboard', requireAuth, branchScopeMiddleware, dashboardRoutes);

// Global Error Handler
app.use('/api/v1/treasury', requireAuth, branchScopeMiddleware, treasuryRoutes);
app.use(errorHandler);
