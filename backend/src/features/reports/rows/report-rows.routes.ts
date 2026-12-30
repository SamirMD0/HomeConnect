import { Router } from 'express';
import { requireRole } from '../../../middleware/role.middleware';
import { validate } from '../../../middleware/validate.middleware';
import { ReportRowsController } from './report-rows.controller';
import type { ReportSlice } from './report-rows.types';
import { reportRowsQuerySchema } from './report-rows.validator';

export const reportRowsRoutes = Router();

const routes: Array<[path: string, slice: ReportSlice]> = [
  ['/customers/collections-follow-up', 'collections-follow-up'],
  ['/customers/new', 'customers-new'],
  ['/customers/debts', 'customers-debts'],
  ['/customers/payments', 'customers-payments'],
  ['/customers/receivables-aging', 'customers-aging'],
  ['/customers/not-paid', 'customers-not-paid'],
  ['/customers/paid', 'customers-paid'],
  ['/products/bought', 'products-bought'],
  ['/products/cost-changes', 'products-cost-changes'],
  ['/suppliers/debts', 'suppliers-debts'],
  ['/suppliers/payables-aging', 'suppliers-aging'],
  ['/suppliers/receiving', 'suppliers-receiving'],
  ['/sales/orders', 'sales-orders'],
  ['/sales/unpaid', 'sales-unpaid'],
  ['/inventory/movements', 'inventory-movements'],
  ['/inventory/reconciliation', 'inventory-reconciliation'],
  ['/customers/financial-integrity', 'customers-financial-integrity'],
  ['/suppliers/financial-integrity', 'suppliers-financial-integrity'],
  ['/sales/summary', 'sales-summary'],
  ['/sales/by-product', 'sales-by-product'],
  ['/sales/by-customer', 'sales-by-customer'],
  ['/sales/profit', 'profit'],
  ['/finance/cash-flow', 'cash-flow'],
  ['/finance/profit-loss', 'management-profit-loss'],
  ['/inventory/valuation', 'inventory-valuation'],
  ['/inventory/low-stock', 'inventory-low-stock'],
  ['/suppliers/paid', 'suppliers-paid'],
  ['/suppliers/not-paid', 'suppliers-not-paid'],
  ['/suppliers/products-sent', 'products-sent-to-company'],
];

for (const [path, slice] of routes) {
  reportRowsRoutes.get(`${path}/export.csv`, requireRole(['ADMIN']), validate(reportRowsQuerySchema, 'query'), ReportRowsController.exportCsv(slice));
  reportRowsRoutes.get(path, requireRole(['ADMIN']), validate(reportRowsQuerySchema, 'query'), ReportRowsController.get(slice));
}
