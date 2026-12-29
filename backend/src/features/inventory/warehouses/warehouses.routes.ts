import { Router, type Request, type Response } from 'express';
import { validate } from '../../../middleware/validate.middleware';
import { requireServiceAdmin } from '../../service/authorization/service-policy';
import { WarehousesService } from './warehouses.service';
import { createWarehouseSchema, moveHistorySchema, moveStockBatchSchema, moveStockSchema, placesQuerySchema, updateWarehouseSchema, warehouseProductsSchema } from './warehouses.validator';

/** Mounted behind the inventory branch scope. All staff read and move; only an
 * administrator creates or edits a warehouse. No password is asked for either. */
export const warehousesRoutes = Router();
const send = (status: number, work: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
  res.status(status).json({ success: true, data: await work(req) });
};

warehousesRoutes.get('/', send(200, (req) => WarehousesService.list(req.user!, req.branchScope!)));
warehousesRoutes.post('/', requireServiceAdmin, validate(createWarehouseSchema), send(201, (req) => WarehousesService.create(req.body, req.user!, req.branchScope!)));
warehousesRoutes.get('/moves', validate(moveHistorySchema, 'query'), send(200, (req) => WarehousesService.moves(req.query, req.user!, req.branchScope!)));
warehousesRoutes.post('/moves', validate(moveStockSchema), send(201, (req) => WarehousesService.move(req.body, req.user!, req.branchScope!)));
warehousesRoutes.post('/moves/batch', validate(moveStockBatchSchema), send(201, (req) => WarehousesService.moveMany(req.body, req.user!, req.branchScope!)));
warehousesRoutes.get('/places', validate(placesQuerySchema, 'query'), send(200, (req) => WarehousesService.places(req.query as never, req.user!, req.branchScope!)));
warehousesRoutes.get('/products/:productId', send(200, (req) => WarehousesService.productPlaces(String(req.params.productId), req.user!, req.branchScope!)));
warehousesRoutes.get('/:warehouseId/products', validate(warehouseProductsSchema, 'query'), send(200, (req) => WarehousesService.products(String(req.params.warehouseId), req.query, req.user!, req.branchScope!)));
warehousesRoutes.patch('/:warehouseId', requireServiceAdmin, validate(updateWarehouseSchema), send(200, (req) => WarehousesService.update(String(req.params.warehouseId), req.body, req.user!, req.branchScope!)));
