import { StockReadService } from '../../inventory/stock-read.service';
import { deriveProductStockStatus } from './product-stock';
import { NextFunction, Request, Response } from 'express';
import { ProductsService } from './products.service';
import { ProductBulkService } from './product-bulk.service';
import { assertProductImageBytes, assertProductImageMimeType } from './product-image';
import {
  BulkProductActionInput, CreateProductInput, ProductActionInput, ProductAuditQueryInput,
  ProductDuplicateQueryInput, ProductListQueryInput, ProductParamsInput, ProductScanQueryInput,
  ProductServiceJobsQueryInput, UpdateProductInput,
  UpdateProductPricingInput, ProductPricingPreviewQueryInput,
  ProductLabelQueryInput, ProductLabelsQueryInput, UpdateProductSkuInput, UpdateProductStockInput,
  NormalizeProductBrandsInput,
  UpdateProductFeaturesInput,
  ProductPricingCardQueryInput, ProductPricingCardsQueryInput,
  ProductPricingCardOverrideInput,
  ProductPricingCardIndexQueryInput,
} from './products.validator';
import { RecordPrintSnapshotInput } from '../../pricing-card/print-snapshot/print-snapshot.validator';

const contextFrom = (req: { headers: Request['headers']; ip?: string }) => ({
  requestId: typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'] : null,
  ipAddress: req.ip ?? null,
});

export class ProductsController {
  static async create(req: Request<unknown, unknown, CreateProductInput>, res: Response, next: NextFunction) {
    try { res.status(201).json({ success: true, data: await ProductsService.create(req.body, req.user!, contextFrom(req)) }); }
    catch (error) { next(error); }
  }
  static async image(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try {
      const image = await ProductsService.getImage(req.params.productId);
      const etag = `W/"${req.params.productId}-${image.updatedAt.getTime()}"`;
      if (req.headers['if-none-match'] === etag) { res.status(304).end(); return; }
      res.setHeader('Content-Type', image.mimeType);
      res.setHeader('Content-Length', String(image.byteSize));
      res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
      res.setHeader('ETag', etag);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(image.data);
    } catch (error) { next(error); }
  }
  static async uploadImage(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try {
      const mimeType = assertProductImageMimeType(req.headers['content-type']);
      const data = assertProductImageBytes(req.body as Buffer, mimeType);
      res.json({ success: true, data: await withStock(req, await ProductsService.uploadImage(req.params.productId, { data, mimeType }, req.user!, contextFrom(req))) });
    } catch (error) { next(error); }
  }
  static async removeImage(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.removeImage(req.params.productId, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async list(req: Request, res: Response, next: NextFunction) {
    try {
      const query = req.query as unknown as ProductListQueryInput;
      const selection = await StockReadService.catalogSelection(req.user!, req.branchScope!, query.stockStatus, query.sortBy === 'stock');
      const result = await ProductsService.list(query, req.user, selection);
      const views = await StockReadService.getMany(result.items.map(item => item.id), req.user!, req.branchScope!);
      result.items = result.items.map(item => { const stock = views.get(item.id)!; return { ...item, stockQuantity: stock.quantity, stockStatus: deriveProductStockStatus({ ...item, stockQuantity: stock.quantity, counted: stock.counted }), stock }; });
      res.json({ success: true, data: result.items, meta: { pagination: { page: result.page, pageSize: result.pageSize, totalItems: result.total, totalPages: Math.ceil(result.total / result.pageSize) } } });
    } catch (error) { next(error); }
  }
  static async brands(req: Request, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.brands()) }); }
    catch (error) { next(error); }
  }
  static async normalizeBrands(req: Request<unknown, unknown, NormalizeProductBrandsInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.normalizeBrands(req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async scan(req: Request, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.scanLookup(req.query as unknown as ProductScanQueryInput)) }); }
    catch (error) { next(error); }
  }
  static async get(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.get(req.params.productId, req.user)) }); }
    catch (error) { next(error); }
  }
  static async pricingPreview(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.getPricingPreview(req.params.productId, req.query as unknown as ProductPricingPreviewQueryInput, req.user)) }); }
    catch (error) { next(error); }
  }
  static async updatePricing(req: Request<ProductParamsInput, unknown, UpdateProductPricingInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.updatePricing(req.params.productId, req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async update(req: Request<ProductParamsInput, unknown, UpdateProductInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.update(req.params.productId, req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async archive(req: Request<ProductParamsInput, unknown, ProductActionInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.archive(req.params.productId, req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async restore(req: Request<ProductParamsInput, unknown, ProductActionInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.restore(req.params.productId, req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async bulkArchive(req: Request<unknown, unknown, BulkProductActionInput>, res: Response, next: NextFunction) {
    try {
      const ids = await ProductBulkService.resolveIds('ARCHIVE', req.body, req.user!, await bulkStockSelection(req));
      res.json({ success: true, data: await ProductBulkService.archive(ids, req.user!, contextFrom(req)) });
    } catch (error) { next(error); }
  }
  static async bulkDelete(req: Request<unknown, unknown, BulkProductActionInput>, res: Response, next: NextFunction) {
    try {
      const ids = await ProductBulkService.resolveIds('DELETE', req.body, req.user!, await bulkStockSelection(req));
      res.json({ success: true, data: await ProductBulkService.delete(ids, req.user!, contextFrom(req)) });
    } catch (error) { next(error); }
  }
  static async label(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.label(req.params.productId, req.query as unknown as ProductLabelQueryInput)) }); }
    catch (error) { next(error); }
  }
  static async labels(req: Request, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.labels(req.query as unknown as ProductLabelsQueryInput)) }); }
    catch (error) { next(error); }
  }
  static async pricingCard(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try {
      const query = req.query as unknown as ProductPricingCardQueryInput;
      res.json({ success: true, data: await withStock(req, await ProductsService.label(req.params.productId, { ...query, includePrice: true, templateMode: true })) });
    } catch (error) { next(error); }
  }
  static async pricingCards(req: Request, res: Response, next: NextFunction) {
    try {
      const query = req.query as unknown as ProductPricingCardsQueryInput;
      res.json({ success: true, data: await withStock(req, await ProductsService.labels({ ...query, includePrice: true, templateMode: true })) });
    } catch (error) { next(error); }
  }
  static async pricingCardIndex(req: Request, res: Response, next: NextFunction) {
    try {
      res.json({ success: true, data: await withStock(req, await ProductsService.pricingCardIndex(req.query as unknown as ProductPricingCardIndexQueryInput)) });
    } catch (error) { next(error); }
  }
  static async recordPricingCardPrint(req: Request<unknown, unknown, RecordPrintSnapshotInput>, res: Response, next: NextFunction) {
    try { res.status(201).json({ success: true, data: await withStock(req, await ProductsService.recordPricingCardPrint(req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async pricingCardPrints(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.listPricingCardPrints(req.params.productId, Number(req.query.limit))) }); }
    catch (error) { next(error); }
  }
  static async updateFeatures(req: Request<ProductParamsInput, unknown, UpdateProductFeaturesInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.updateFeatures(req.params.productId, req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async labelSecretPreview(req: Request, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.labelSecretPreview(String(req.params.productId), req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async pricingCardSecretPreview(req: Request<ProductParamsInput, unknown, ProductPricingCardOverrideInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.pricingCardSecretPreview(req.params.productId, req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async labelsSecretPreview(req: Request, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.labelsSecretPreview(req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async updateSku(req: Request<ProductParamsInput, unknown, UpdateProductSkuInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.updateSku(req.params.productId, req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async regenerateSku(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.regenerateSku(req.params.productId, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async updateStock(req: Request<ProductParamsInput, unknown, UpdateProductStockInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.updateStock(req.params.productId, req.body, req.user!, contextFrom(req))) }); }
    catch (error) { next(error); }
  }
  static async audit(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.audit(req.params.productId, req.query as unknown as ProductAuditQueryInput)) }); }
    catch (error) { next(error); }
  }
  static async checkDuplicate(req: Request, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await withStock(req, await ProductsService.checkDuplicate(req.query as unknown as ProductDuplicateQueryInput)) }); }
    catch (error) { next(error); }
  }
  static async serviceJobs(req: Request<ProductParamsInput>, res: Response, next: NextFunction) {
    try {
      const result = await ProductsService.serviceJobs(req.params.productId, req.query as unknown as ProductServiceJobsQueryInput, req.branchScope!);
      res.json({ success: true, data: result.items, meta: { pagination: { page: result.page, pageSize: result.pageSize, totalItems: result.total, totalPages: Math.ceil(result.total / result.pageSize) } } });
    } catch (error) { next(error); }
  }
}

async function withStock<T>(req: Request<any>, value: T): Promise<T> {
  if (!value || typeof value !== 'object' || !('stockQuantity' in value) || !('id' in value)) return value;
  const product = value as T & { id: string; stockQuantity: number; trackStock: boolean; lowStockThreshold: number | null };
  const stock = await StockReadService.get(product.id, req.user!, req.branchScope!);
  return { ...product, stockQuantity: stock.quantity, stockStatus: deriveProductStockStatus({ ...product, stockQuantity: stock.quantity, counted: stock.counted }), stock };
}

/** The same stock view the list used, so "every matching product" matches what the admin saw. */
async function bulkStockSelection(req: Request<unknown, unknown, BulkProductActionInput>) {
  const status = req.body.matching?.stockStatus;
  if (!status) return {};
  return StockReadService.catalogSelection(req.user!, req.branchScope!, status, false);
}
