import { branchScopeMiddleware } from '../../middleware/branch-scope.middleware';
import { recordScopeGuard } from '../../middleware/branch-parent.middleware';
import { Router } from 'express';
import { supplierReceivingsRoutes } from './receiving/supplier-receivings.routes';
import { validate } from '../../middleware/validate.middleware';
import { InventoryController } from './inventory.controller';
import {
  batchVerifyOpeningCountSchema,
  inventoryMovementListSchema,
  lowStockListSchema,
  onboardingWorklistSchema,
} from './inventory.validator';
import { requireServiceAdmin } from '../service/authorization/service-policy';
import { stockTransfersRoutes } from '../stock-transfers/stock-transfers.routes';
import { unassignedStockRoutes } from './unassigned-stock.routes';
import { stockExceptionsRoutes } from './stock-exceptions/stock-exceptions.routes';
import { warehousesRoutes } from './warehouses/warehouses.routes';

export const inventoryRoutes = Router();
inventoryRoutes.use(branchScopeMiddleware);
inventoryRoutes.use('/transfers', stockTransfersRoutes);
inventoryRoutes.use('/unassigned', unassignedStockRoutes);
inventoryRoutes.use('/stock-exceptions', stockExceptionsRoutes);
inventoryRoutes.use('/warehouses', warehousesRoutes);
inventoryRoutes.use('/receivings', branchScopeMiddleware, recordScopeGuard('receiving'), supplierReceivingsRoutes);

inventoryRoutes.get('/onboarding/pending', validate(onboardingWorklistSchema, 'query'), InventoryController.pendingOnboarding);
inventoryRoutes.post('/onboarding/batch', requireServiceAdmin, validate(batchVerifyOpeningCountSchema), InventoryController.batchVerifyOpeningCount);
inventoryRoutes.get('/summary', InventoryController.summary);
inventoryRoutes.get('/branch-summary', InventoryController.branchSummary);
inventoryRoutes.get('/low-stock', validate(lowStockListSchema, 'query'), InventoryController.lowStock);
inventoryRoutes.get('/movements', validate(inventoryMovementListSchema, 'query'), InventoryController.movements);
