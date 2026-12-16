import type { NextFunction, Request, Response } from 'express';
import { DashboardAnalyticsService } from './dashboard.service';
import type { DashboardActivityQueryInput, DashboardMonthEndQueryInput, DashboardQueryInput } from './dashboard.validator';

export class DashboardAnalyticsController {
  static overview = handler((req, options) => DashboardAnalyticsService.overview(req.query as unknown as DashboardQueryInput, options, req.branchScope!));
  static customerFinancial = handler((req, options) => DashboardAnalyticsService.customerFinancial(req.query as unknown as DashboardQueryInput, options, req.branchScope!));
  static supplierFinancial = handler((req, options) => DashboardAnalyticsService.supplierFinancial(req.query as unknown as DashboardQueryInput, options, req.branchScope!));
  static serviceSummary = handler((req, options) => DashboardAnalyticsService.serviceSummary(req.query as unknown as DashboardQueryInput, options, req.branchScope!));
  static productSummary = handler((req, options) => DashboardAnalyticsService.productSummary(req.query as unknown as DashboardQueryInput, options, req.branchScope!));
  static salesSummary = handler((req, options) => DashboardAnalyticsService.salesSummary(req.query as unknown as DashboardQueryInput, options, req.branchScope!));
  static alerts = handler((req, options) => DashboardAnalyticsService.alerts(req.query as unknown as DashboardQueryInput, options, req.branchScope!));
  static activity = handler((req, options) => DashboardAnalyticsService.activity((req.query as unknown as DashboardActivityQueryInput).limit, options, req.branchScope!, (req.query as unknown as DashboardActivityQueryInput).type));
  static monthEnd = handler((req, options) => DashboardAnalyticsService.monthEnd((req.query as unknown as DashboardMonthEndQueryInput).month, options, req.branchScope!));
}

function handler(load: (req: Request, options: { role: string; bypassCache: boolean }) => Promise<unknown>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await load(req, {
        role: req.user?.role ?? 'EMPLOYEE',
        bypassCache: req.header('x-dashboard-refresh') === 'true',
      });
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };
}
