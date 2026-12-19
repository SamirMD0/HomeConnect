import express, { Router } from 'express';
import { branchScopeMiddleware } from '../../../middleware/branch-scope.middleware';
import { validate } from '../../../middleware/validate.middleware';
import { MAX_PRODUCT_IMAGE_BYTES, PRODUCT_IMAGE_MIME_TYPES } from './product-image';
import { requireServiceAdmin } from '../authorization/service-policy';
import { ProductsController } from './products.controller';
import {
  bulkProductActionSchema, createProductSchema, productActionSchema, productAuditQuerySchema,
  productDuplicateQuerySchema, productListQuerySchema, productParamsSchema, productScanQuerySchema,
  productServiceJobsQuerySchema, updateProductSchema,
  updateProductPricingSchema, productPricingPreviewQuerySchema,
  productLabelQuerySchema, productLabelsQuerySchema, updateProductSkuSchema, updateProductStockSchema,
  productLabelOverrideSchema, productLabelsOverrideSchema,
  regenerateProductSkuSchema,
  normalizeProductBrandsSchema,
  updateProductFeaturesSchema,
  productPricingCardQuerySchema, productPricingCardsQuerySchema,
  productPricingCardOverrideSchema,
  productPricingCardIndexQuerySchema,
} from './products.validator';
import { printSnapshotListQuerySchema, recordPrintSnapshotSchema } from '../../pricing-card/print-snapshot/print-snapshot.validator';
import { InventoryController } from '../../inventory/inventory.controller';
import { inventoryProductParamsSchema, stockMovementSchema, verifyOpeningCountSchema } from '../../inventory/inventory.validator';
import { ProductImportController } from './product-import.controller';
import { applyCostFillSchema, commitProductImportSchema, createProductImportSchema, previewCostFillSchema, productImportParamsSchema, updateProductImportSchema } from './product-import.validator';

export const productsRoutes = Router();

productsRoutes.get('/', branchScopeMiddleware, validate(productListQuerySchema, 'query'), ProductsController.list);
productsRoutes.post('/', validate(createProductSchema), ProductsController.create);
productsRoutes.post('/imports', requireServiceAdmin, validate(createProductImportSchema), ProductImportController.create);
productsRoutes.get('/imports/:importId', requireServiceAdmin, validate(productImportParamsSchema, 'params'), ProductImportController.get);
productsRoutes.patch('/imports/:importId', requireServiceAdmin, validate(productImportParamsSchema, 'params'), validate(updateProductImportSchema), ProductImportController.update);
productsRoutes.post('/imports/:importId/commit', requireServiceAdmin, branchScopeMiddleware, validate(productImportParamsSchema, 'params'), validate(commitProductImportSchema), ProductImportController.commit);
productsRoutes.post('/cost-fill/preview', requireServiceAdmin, validate(previewCostFillSchema), ProductImportController.previewCostFill);
productsRoutes.post('/cost-fill/apply', requireServiceAdmin, validate(applyCostFillSchema), ProductImportController.applyCostFill);
productsRoutes.get('/check-duplicate', validate(productDuplicateQuerySchema, 'query'), ProductsController.checkDuplicate);
productsRoutes.post('/brands/normalize', requireServiceAdmin, validate(normalizeProductBrandsSchema), ProductsController.normalizeBrands);
// Must stay above `GET /:productId`, or "brands" is parsed as a product id.
productsRoutes.get('/brands', ProductsController.brands);
// Must stay above `GET /:productId`, or "labels" is parsed as a product id.
productsRoutes.get('/labels', validate(productLabelsQuerySchema, 'query'), ProductsController.labels);
productsRoutes.get('/pricing-cards/index', validate(productPricingCardIndexQuerySchema, 'query'), ProductsController.pricingCardIndex);
productsRoutes.get('/pricing-cards', validate(productPricingCardsQuerySchema, 'query'), ProductsController.pricingCards);
productsRoutes.post('/pricing-cards/print-snapshot', requireServiceAdmin, validate(recordPrintSnapshotSchema), ProductsController.recordPricingCardPrint);
productsRoutes.post('/labels/secret-preview', requireServiceAdmin, validate(productLabelsOverrideSchema), ProductsController.labelsSecretPreview);
// Same ordering rule as `/labels`. Any authenticated user may scan: it is a
// read of the same catalogue the Products page already shows, minus pricing.
productsRoutes.get('/scan', validate(productScanQuerySchema, 'query'), ProductsController.scan);
productsRoutes.get('/:productId/label', validate(productParamsSchema, 'params'), validate(productLabelQuerySchema, 'query'), ProductsController.label);
productsRoutes.get('/:productId/pricing-card', validate(productParamsSchema, 'params'), validate(productPricingCardQuerySchema, 'query'), ProductsController.pricingCard);
productsRoutes.post('/:productId/pricing-card/secret-preview', requireServiceAdmin, validate(productParamsSchema, 'params'), validate(productPricingCardOverrideSchema), ProductsController.pricingCardSecretPreview);
productsRoutes.get('/:productId/pricing-cards/prints', validate(productParamsSchema, 'params'), validate(printSnapshotListQuerySchema, 'query'), ProductsController.pricingCardPrints);
productsRoutes.post('/:productId/label/secret-preview', requireServiceAdmin, validate(productParamsSchema, 'params'), validate(productLabelOverrideSchema), ProductsController.labelSecretPreview);

// Raw binary upload: the file is PUT as-is with an image Content-Type, so no
// multipart parser or base64 inflation is involved.
const productImageBody = express.raw({
  type: [...PRODUCT_IMAGE_MIME_TYPES],
  limit: MAX_PRODUCT_IMAGE_BYTES,
});
productsRoutes.get('/:productId/image', validate(productParamsSchema, 'params'), ProductsController.image);
productsRoutes.put('/:productId/image', branchScopeMiddleware, validate(productParamsSchema, 'params'), productImageBody, ProductsController.uploadImage);
productsRoutes.delete('/:productId/image', branchScopeMiddleware, validate(productParamsSchema, 'params'), ProductsController.removeImage);
productsRoutes.get('/:productId/audit', requireServiceAdmin, validate(productParamsSchema, 'params'), validate(productAuditQuerySchema, 'query'), ProductsController.audit);
productsRoutes.use('/:productId/service-jobs', branchScopeMiddleware);
productsRoutes.get('/:productId/service-jobs', validate(productParamsSchema, 'params'), validate(productServiceJobsQuerySchema, 'query'), ProductsController.serviceJobs);
productsRoutes.get('/:productId/inventory', branchScopeMiddleware, validate(inventoryProductParamsSchema, 'params'), InventoryController.productInventory);
productsRoutes.post('/:productId/opening-count', requireServiceAdmin, branchScopeMiddleware, validate(inventoryProductParamsSchema, 'params'), validate(verifyOpeningCountSchema), InventoryController.verifyOpeningCount);
productsRoutes.post('/:productId/stock-movements', branchScopeMiddleware, validate(inventoryProductParamsSchema, 'params'), validate(stockMovementSchema), InventoryController.createMovement);
productsRoutes.get('/:productId/pricing-preview', validate(productParamsSchema, 'params'), validate(productPricingPreviewQuerySchema, 'query'), ProductsController.pricingPreview);
productsRoutes.patch('/:productId/pricing', requireServiceAdmin, branchScopeMiddleware, validate(productParamsSchema, 'params'), validate(updateProductPricingSchema), ProductsController.updatePricing);
productsRoutes.patch('/:productId/sku', requireServiceAdmin, branchScopeMiddleware, validate(productParamsSchema, 'params'), validate(updateProductSkuSchema), ProductsController.updateSku);
productsRoutes.post('/:productId/regenerate-sku', requireServiceAdmin, branchScopeMiddleware, validate(productParamsSchema, 'params'), validate(regenerateProductSkuSchema), ProductsController.regenerateSku);
productsRoutes.patch('/:productId/stock', requireServiceAdmin, branchScopeMiddleware, validate(productParamsSchema, 'params'), validate(updateProductStockSchema), ProductsController.updateStock);
productsRoutes.patch('/:productId/features', requireServiceAdmin, branchScopeMiddleware, validate(productParamsSchema, 'params'), validate(updateProductFeaturesSchema), ProductsController.updateFeatures);
// Bulk paths are above the :productId routes; "bulk" is never parsed as an id.
productsRoutes.post('/bulk/archive', requireServiceAdmin, branchScopeMiddleware, validate(bulkProductActionSchema), ProductsController.bulkArchive);
productsRoutes.post('/bulk/delete', requireServiceAdmin, branchScopeMiddleware, validate(bulkProductActionSchema), ProductsController.bulkDelete);
productsRoutes.post('/:productId/archive', requireServiceAdmin, branchScopeMiddleware, validate(productParamsSchema, 'params'), validate(productActionSchema), ProductsController.archive);
productsRoutes.post('/:productId/restore', requireServiceAdmin, branchScopeMiddleware, validate(productParamsSchema, 'params'), validate(productActionSchema), ProductsController.restore);
productsRoutes.patch('/:productId', branchScopeMiddleware, validate(productParamsSchema, 'params'), validate(updateProductSchema), ProductsController.update);
productsRoutes.get('/:productId', branchScopeMiddleware, validate(productParamsSchema, 'params'), ProductsController.get);
