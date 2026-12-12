import { StockReadService } from '../../inventory/stock-read.service';
import { requireCurrentAdmin } from '../../../lib/admin-verification';
import type { NextFunction, Request, Response } from 'express';
import { ReportRowsService } from './report-rows.service';
import type { ReportSlice } from './report-rows.types';
import type { ReportRowsQueryInput } from './report-rows.validator';

export class ReportRowsController {
  static get(slice: ReportSlice) {
    return async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (slice === 'management-profit-loss') await requireCurrentAdmin(req.user!.userId, { action: 'READ_MANAGEMENT_PROFIT', domainLabel: 'management profit and loss' });
        const report = await ReportRowsService.get(slice, req.query as unknown as ReportRowsQueryInput, undefined, await reportScope(req, slice));
        res.status(200).json({ success: true, ...report });
      } catch (error) { next(error); }
    };
  }

  static exportCsv(slice: ReportSlice) {
    return async (req: Request, res: Response, next: NextFunction) => {
      try {
        if (slice === 'management-profit-loss') await requireCurrentAdmin(req.user!.userId, { action: 'EXPORT_MANAGEMENT_PROFIT', domainLabel: 'management profit and loss' });
        const result = await ReportRowsService.exportCsv(slice, req.query as unknown as ReportRowsQueryInput, undefined, await reportScope(req, slice));
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
        res.status(200).send(result.csv);
      } catch (error) { next(error); }
    };
  }
}

async function reportScope(req: Request, slice: ReportSlice) {
  if (!slice.startsWith('inventory-')) return req.branchScope!;
  const policy = await StockReadService.policy(req.user!, req.branchScope!);
  return { mode: req.branchScope!.mode, branchIds: policy.branchIds, includeUnassigned: policy.admin && req.branchScope!.mode === 'all' };
}
