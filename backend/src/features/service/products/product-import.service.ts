import { displayModel } from '../../../../../shared/product-model';
import { BranchStockService } from '../../inventory/branch-stock.service';
import { Prisma, ServiceAuditAction, ServiceAuditRecordType, StockMovementType } from '@prisma/client';
import { AppError, NotFoundError } from '../../../lib/errors';
import { prisma } from '../../../lib/prisma';
import { requireCurrentAdmin } from '../../../lib/admin-verification';
import { runFinancialTransaction } from '../../financial/infrastructure/transaction';
import { CategoriesService } from '../../categories/categories.service';
import { assertServiceAdmin } from '../authorization/service-policy';
import type { RequestContext, ServiceMutationUser } from '../domain/service-types';
import { writeServiceAudit } from '../audit/service-audit';
import { generateInternalBarcode } from './product-internal-barcode';
import { generateProductSku } from './product-sku';
import {
  importFileHash,
  normalizeExternalCode,
  parseProductInventoryCsv,
  QUANTITY_ISSUE,
  type ParsedProductImportRow,
  type ProductImportLayout,
} from './product-import.parser';
import { MatchIndex, brandKey, classifyMatch, type MatchResult } from './product-import.matcher';
import type {
  CommitProductImportInput,
  CreateProductImportInput,
  UpdateProductImportInput,
} from './product-import.validator';
import { ALL_PRODUCT_IMPORT_BRANDS, detectProductBrand, productImportRowBrand } from './product-catalog-defaults';
import { detectProductCategory, productCategoryGroup } from './product-category-detection';
import { StockExceptionsService } from '../../inventory/stock-exceptions/stock-exceptions.service';

type DbClient = Prisma.TransactionClient;
type ImportDraft = Prisma.ProductImportGetPayload<Record<string, never>>;

export interface ProductImportMatch {
  id: string;
  sku: string;
  name: string;
  model: string;
  brand: string | null;
  isActive: boolean;
  trackStock: boolean;
  stockQuantity: number;
  hasOpeningBalance: boolean;
  /** Old stock that is in no branch yet. */
  unassignedQuantity: number;
  /** `warehouses` holds only the places with stock; `quantity` stays the branch total. */
  branchStock: Array<{ branchId: string; quantity: number; counted: boolean; warehouses?: Array<{ id: string; quantity: number }> }>;
  /** SAME or POSSIBLE; different products are listed in `differentFrom` instead. */
  bucket: 'SAME' | 'POSSIBLE';
  reasons: string[];
  similarity: number;
}

export interface ProductImportConflict {
  kind: 'FILE_CODE' | 'FILE_SIMILAR' | 'EXTERNAL_CODE' | 'MODEL' | 'NAME_MODEL' | 'LIKELY_SAME' | 'POSSIBLE' | 'CATEGORY';
  message: string;
  productId?: string;
  rowNumber?: number;
}

/** A look-alike that the matcher decided is a different product: shown, never merged. */
export interface ProductImportLookAlike {
  productId?: string;
  rowNumber?: number;
  label: string;
  reasons: string[];
}

export interface ProductImportSimilarRow {
  rowNumber: number;
  externalCode: string;
  description: string;
  brand: string | null;
  bucket: 'SAME' | 'POSSIBLE';
  reasons: string[];
}

export type ProductImportMatchBucket = 'SAME' | 'POSSIBLE' | 'DIFFERENT' | 'NEW';

export interface ProductImportSuggestedDecision {
  action: 'CREATE' | 'MERGE' | 'COMBINE';
  targetProductId?: string;
  targetRowNumber?: number;
  inventoryAction?: 'OPEN_BRANCH';
}

type RowEdit = NonNullable<UpdateProductImportInput['rowEdits']>[number];
type DraftRow = ParsedProductImportRow & { edit?: Omit<RowEdit, 'rowNumber'> };

export interface ProductImportPreviewRow extends ParsedProductImportRow {
  original: { name: string; model: string; brand: string | null };
  model: string;
  editedFields: Array<'name' | 'model' | 'brand'>;
  sharedCode: boolean;
  categoryId: string | null | undefined;
  status: 'READY' | 'CONFLICT' | 'INVALID';
  conflicts: ProductImportConflict[];
  matches: ProductImportMatch[];
  similarRows: ProductImportSimilarRow[];
  differentFrom: ProductImportLookAlike[];
  matchBucket: ProductImportMatchBucket;
  suggestedDecision: ProductImportSuggestedDecision | null;
  /** The file gives no cost: imported anyway, shown in red. */
  costMissing: boolean;
  /** Only a quantity issue: the admin may type a quantity instead of excluding the row. */
  quantityFixable: boolean;
}

export class ProductImportService {
  static async createDraft(input: CreateProductImportInput, user: ServiceMutationUser) {
    assertServiceAdmin(user);
    const selectedBrand = input.brand.trim();
    const rows = parseProductInventoryCsv(input.csvText).map((row) => ({
      // The organized layout names its own brand (empty means unknown); the
      // report layout's brand is detected from the description.
      ...row, brand: row.layout === 'ORGANIZED' ? row.brand ?? null : detectProductBrand(row.description),
      productType: detectProductCategory(row.description),
    }));
    const draft = await prisma.productImport.create({
      data: {
        fileName: input.fileName,
        fileHash: importFileHash(input.csvText),
        sourceSystem: normalizeSourceSystem(input.sourceSystem),
        brand: selectedBrand,
        rows: rows as unknown as Prisma.InputJsonValue,
        categoryMappings: {},
        createdById: user.userId,
      },
    });
    return buildPreview(draft);
  }

  static async getDraft(id: string, user: ServiceMutationUser) {
    assertServiceAdmin(user);
    const draft = await findDraft(id);
    return buildPreview(draft);
  }

  static async updateDraft(id: string, input: UpdateProductImportInput, user: ServiceMutationUser) {
    assertServiceAdmin(user);
    const existing = await findDraft(id);
    assertDraft(existing);
    const edits = new Map(input.rowEdits?.map(({ rowNumber, ...edit }) => [rowNumber, edit]));
    const repeated = edits.size !== (input.rowEdits?.length ?? 0);
    const rows = (existing.rows as unknown as DraftRow[]).map((row) => {
      const patch = edits.get(row.rowNumber);
      if (!patch) return row;
      edits.delete(row.rowNumber);
      return { ...row, edit: { ...row.edit, ...patch } };
    });
    if (edits.size || repeated)
      throw new AppError('Unknown or repeated CSV row', 400, 'INVALID_IMPORT_ROW');
    const draft = await prisma.productImport.update({
      where: { id, status: 'DRAFT', updatedAt: input.updatedAt ? new Date(input.updatedAt) : existing.updatedAt },
      data: {
        ...(input.rowEdits && { rows: rows as unknown as Prisma.InputJsonValue }),
        ...(input.categoryMappings && { categoryMappings: input.categoryMappings }),
      },
    }).catch((error: unknown) => {
      if ((error as { code?: string })?.code === 'P2025')
        throw new AppError('Another session changed this draft. Refresh the preview before saving again.', 409, 'IMPORT_DRAFT_CHANGED');
      throw error;
    });
    return buildPreview(draft);
  }

  static async commit(
    id: string,
    input: CommitProductImportInput,
    user: ServiceMutationUser,
    context: RequestContext
  ) {
    assertServiceAdmin(user);
    const branchId = BranchStockService.writeBranch(context.branchScope);
    const result = await runFinancialTransaction(async (tx) => {
      const draft = await tx.productImport.findUnique({ where: { id } });
      if (!draft) throw new NotFoundError('Product import not found');
      if (draft.status === 'COMMITTED') return draft.result;
      assertDraft(draft);

      await checkStockSnapshots(tx, branchId, input.decisions, input.warehouseId);
      const preview = await buildPreview(draft, tx);
      const codeOwners = new Map<string, { id: string; model: string }>();
      const unlinked: Array<{ rowNumber: number; externalCode: string; productId: string }> = [];
      const decisions = new Map(input.decisions.map((decision) => [decision.rowNumber, decision]));
      if (input.decisions.some((decision) => decision.inventoryAction === 'RECONCILE')) {
        await requireCurrentAdmin(user.userId, {
          action: 'COMMIT_PRODUCT_CSV_IMPORT',
          recordType: 'PRODUCT_IMPORT',
          recordId: id,
          ipAddress: context.ipAddress,
          domainLabel: 'product import inventory reconciliation',
        }, tx);
      }

      const actor = await tx.user.findUniqueOrThrow({ where: { id: user.userId }, select: { fullName: true, username: true } });
      const summary = { created: 0, merged: 0, combined: 0, excluded: 0, openingCounts: 0, reconciled: 0, costMissing: 0, missingEntries: 0, missingUnits: 0, placed: 0 };
      const items: Array<{ rowNumber: number; action: string; productId?: string }> = [];
      // A typed quantity fixes a row whose only issue is the file's quantity.
      const quantityOf = (row: ProductImportPreviewRow) => (row.quantityFixable ? decisions.get(row.rowNumber)?.quantity : undefined) ?? row.quantity;
      const fixedElsewhere = input.decisions.find((decision) => decision.quantity !== undefined && !preview.rows.find((row) => row.rowNumber === decision.rowNumber)?.quantityFixable);
      if (fixedElsewhere) throw unresolved(fixedElsewhere, 'Only a row with an invalid quantity takes a typed quantity');
      const combinedQuantities = new Map(preview.rows.map((row) => [row.rowNumber, quantityOf(row)]));
      const combinedCodes = new Map<number, string[]>();
      // M9: a negative file quantity becomes a Missing entry. Combined rows are netted below.
      const combinedMissing = new Map(preview.rows.map((row) => [row.rowNumber, row.missingQuantity ?? 0]));
      for (const decision of input.decisions.filter((item) => item.action === 'COMBINE')) {
        const source = preview.rows.find((row) => row.rowNumber === decision.rowNumber);
        const target = preview.rows.find((row) => row.rowNumber === decision.targetRowNumber);
        if (!source || !target || source.rowNumber === target.rowNumber) throw unresolved(source ?? { rowNumber: decision.rowNumber }, 'Choose a different CSV row to combine into');
        const sameCode = normalizeExternalCode(source.externalCode) === normalizeExternalCode(target.externalCode);
        const lookAlike = source.similarRows.some((item) => item.rowNumber === target.rowNumber);
        if (!sameCode && !lookAlike) throw unresolved(source, 'Only rows with the same code, or rows the preview lists as the same or possibly the same, can be combined');
        if (brandKey(source.brand) && brandKey(target.brand) && brandKey(source.brand) !== brandKey(target.brand)) throw unresolved(source, 'Only rows with the same brand can be combined');
        if (decisions.get(target.rowNumber)?.action === 'COMBINE') throw unresolved(source, 'The target CSV row must create, merge, or exclude the combined product');
        combinedQuantities.set(target.rowNumber, (combinedQuantities.get(target.rowNumber) ?? quantityOf(target)) + quantityOf(source));
        combinedMissing.set(target.rowNumber, (combinedMissing.get(target.rowNumber) ?? 0) + (source.missingQuantity ?? 0));
        // The combined row's own code is kept as another import code of the
        // product, so importing the file again finds it instead of duplicating.
        if (!sameCode) combinedCodes.set(target.rowNumber, [...(combinedCodes.get(target.rowNumber) ?? []), source.externalCode]);
      }
      // Net each row's signed total (units minus shortage): 5 + (-3) is 2 sellable and
      // nothing missing; 2 + (-5) is 0 sellable and 3 missing. Never both.
      for (const [rowNumber, quantity] of combinedQuantities) {
        const net = quantity - (combinedMissing.get(rowNumber) ?? 0);
        combinedQuantities.set(rowNumber, Math.max(net, 0));
        combinedMissing.set(rowNumber, Math.max(-net, 0));
      }
      // Several rows may belong to one existing product (codes combined by an
      // earlier import). A branch is opened once, so their units are added first.
      const branchTotals = new Map<string, number>();
      const modes = new Map<string, string>();
      if (decisions.size !== input.decisions.length) throw new AppError('Repeated import decision', 400, 'INVALID_IMPORT_ROW');
      for (const decision of input.decisions) {
        if (decision.action !== 'MERGE' || !['OPEN_BRANCH', 'RECONCILE'].includes(decision.inventoryAction ?? '') || !decision.targetProductId) continue;
        if (!combinedQuantities.has(decision.rowNumber)) throw unresolved(decision, 'Unknown row');
        const mode = modes.get(decision.targetProductId);
        if (mode && mode !== decision.inventoryAction) throw unresolved(decision, 'Use one stock action per product');
        modes.set(decision.targetProductId, decision.inventoryAction!);
        const net = (combinedQuantities.get(decision.rowNumber) ?? 0) - (combinedMissing.get(decision.rowNumber) ?? 0);
        branchTotals.set(decision.targetProductId, (branchTotals.get(decision.targetProductId) ?? 0) + net);
      }

      for (const row of preview.rows) {
        const decision = decisions.get(row.rowNumber);
        if (row.status === 'INVALID' && decision?.action !== 'EXCLUDE' && !(row.quantityFixable && decision?.quantity !== undefined)) {
          throw unresolved(row, 'Fix invalid row values or category mappings, or exclude the row');
        }
        if (row.status === 'CONFLICT' && !decision) throw unresolved(row, 'Choose how to resolve this conflict');
        const action = decision?.action ?? 'CREATE';
        if (action === 'COMBINE') {
          summary.combined += 1;
          items.push({ rowNumber: row.rowNumber, action });
          continue;
        }
        if (action === 'EXCLUDE') {
          if ([...input.decisions].some((item) => item.action === 'COMBINE' && item.targetRowNumber === row.rowNumber)) {
            throw unresolved(row, 'A combined target cannot be excluded');
          }
          summary.excluded += 1;
          items.push({ rowNumber: row.rowNumber, action });
          continue;
        }

        const externalCode = row.externalCode.trim();
        const normalizedCode = normalizeExternalCode(externalCode);
        const name = row.description.trim();
        const importQuantity = combinedQuantities.get(row.rowNumber) ?? row.quantity;
        const recordMissing = async (productId: string, missing = combinedMissing.get(row.rowNumber) ?? 0) => {
          if (missing <= 0) return;
          await StockExceptionsService.createFromImport(tx, { productId, branchId, quantity: missing, userId: user.userId, importId: draft.id,
            fileName: draft.fileName, rowNumber: row.rowNumber, externalCode });
          summary.missingEntries += 1;
          summary.missingUnits += missing;
        };
        if (!externalCode || !name) throw unresolved(row, 'Code and name are required');
        if (action === 'CREATE' && row.status === 'CONFLICT') {
          if (row.conflicts.some(c => ['MODEL', 'NAME_MODEL'].includes(c.kind))) {
            throw unresolved(row, 'Review the model or merge with the existing product. CSV codes cannot be reassigned.');
          }
        }
        const categoryId = row.categoryId ?? null;
        const brand = row.brand ?? null;
        if (categoryId) await CategoriesService.assertAssignable(categoryId, tx);

        if (action === 'CREATE') {
          const owner = codeOwners.get(normalizedCode) ?? await assertCreateAvailable(draft.sourceSystem, normalizedCode, brand, row.model, tx);
          if (owner && normalizeText(owner.model) === normalizeText(row.model))
            throw unresolved(row, 'This code already belongs to this model. Choose a different model or use the existing product.');
          if (owner && codeOwners.has(normalizedCode)) await assertModelAvailable(brand, row.model, tx);
          const product = await tx.product.create({
            data: {
              sku: await generateProductSku(tx),
              name,
              model: row.model,
              barcode: await generateInternalBarcode(tx),
              brand,
              categoryId,
              costPrice: row.costUsd == null ? null : new Prisma.Decimal(row.costUsd),
              ...(row.specifications?.length ? { specifications: row.specifications as Prisma.InputJsonValue } : {}),
              ...(row.specificationNotes ? { specificationNotes: row.specificationNotes } : {}),
              priceCurrency: 'USD',
              trackStock: true,
              stockQuantity: 0,
              createdById: user.userId,
            },
          });
          if (owner) unlinked.push({ rowNumber: row.rowNumber, externalCode, productId: product.id });
          else await attachExternalIdentifier(product.id, draft, externalCode, normalizedCode, tx);
          codeOwners.set(normalizedCode, owner ?? { id: product.id, model: row.model });
          await attachCombinedCodes(product.id, draft, combinedCodes.get(row.rowNumber), tx);
          await BranchStockService.open(tx, { productId: product.id, branchId, warehouseId: input.warehouseId, quantity: importQuantity, userId: user.userId, reason: 'CSV import opening count' });
          await writeServiceAudit({
            recordType: ServiceAuditRecordType.PRODUCT,
            recordId: product.id,
            action: ServiceAuditAction.CREATE,
            changedById: user.userId,
            changedByName: actor.fullName,
            changedByUsername: actor.username,
            reason: 'Product created from CSV import',
            beforeValues: {},
            afterValues: importProductSnapshot(product, externalCode),
            requestId: context.requestId,
            ipAddress: context.ipAddress,
          }, tx);
          await recordMissing(product.id);
          summary.created += 1;
          if (row.costUsd == null) summary.costMissing += 1;
          summary.openingCounts += 1;
          items.push({ rowNumber: row.rowNumber, action, productId: product.id });
          continue;
        }

        const targetId = decision?.targetProductId;
        if (!targetId) throw unresolved(row, 'Select a product to merge into');
        const existing = await tx.product.findUnique({ where: { id: targetId } });
        if (!existing) throw unresolved(row, 'The selected product no longer exists');
        const otherOwner = row.conflicts.some(c => c.kind === 'EXTERNAL_CODE' && c.productId !== targetId);
        if (otherOwner && (!row.sharedCode || !row.matches.some(m => m.id === targetId)))
          throw unresolved(row, 'The code is linked to another product. Review the match again.');

        const mergeFields = new Set([...(decision?.mergeFields ?? []), ...row.editedFields]);
        const updated = await tx.product.update({
          where: { id: targetId },
          data: {
            ...(mergeFields.has('name') ? { name } : {}),
            ...(mergeFields.has('model') ? { model: row.model } : {}),
            ...(mergeFields.has('brand') ? { brand } : {}),
            // The file changes an existing product's quantity only: its category,
            // even a blank one, changes when the admin ticks "category".
            ...(mergeFields.has('category') ? { categoryId } : {}),
            ...(mergeFields.has('specifications') && row.specifications?.length ? { specifications: row.specifications as Prisma.InputJsonValue } : {}),
            ...(mergeFields.has('specifications') && row.specificationNotes ? { specificationNotes: row.specificationNotes } : {}),
            updatedById: user.userId,
          },
        });
        if (otherOwner) unlinked.push({ rowNumber: row.rowNumber, externalCode, productId: targetId });
        else await attachExternalIdentifier(targetId, draft, externalCode, normalizedCode, tx);
        await attachCombinedCodes(targetId, draft, combinedCodes.get(row.rowNumber), tx);

        const inventoryAction = decision?.inventoryAction ?? 'KEEP';
        // Old stock that was never put in a branch: the file is the count of this
        // branch, so it is placed here before it is set to the file's quantity.
        const placeOldStock = async () => {
          if (decision?.placeUnassignedIn !== branchId) throw unresolved(row, 'Choose whether to place the unassigned stock in this branch');
          if (!existing.trackStock) await tx.product.update({ where: { id: targetId }, data: { trackStock: true } });
          await BranchStockService.place(tx, { productId: targetId, branchId, warehouseId: input.warehouseId, quantity: existing.unassignedQuantity, userId: user.userId, reason: 'CSV import: old stock placed in this branch', idempotencyKey: `import:${id}:${targetId}` });
          summary.placed += 1;
        };
        try {
        if (inventoryAction === 'OPENING') {
          await BranchStockService.open(tx, { productId: targetId, branchId, warehouseId: input.warehouseId, quantity: importQuantity, userId: user.userId, reason: 'CSV import opening count' });
          summary.openingCounts += 1;
        } else if (inventoryAction === 'OPEN_BRANCH' && branchTotals.has(targetId)) {
          // The file's stock is added only to a branch that was never counted,
          // so a second branch gets its units and a repeated file changes nothing.
          const net = branchTotals.get(targetId)!;
          branchTotals.delete(targetId);
          const branch = await tx.productBranchStock.findUnique({ where: { productId_branchId: { productId: targetId, branchId } } });
          if (!branch?.openedAt && !branch?.quantity) {
            if (existing.unassignedQuantity > 0) {
              await placeOldStock();
              if (existing.unassignedQuantity !== Math.max(net, 0)) {
                await BranchStockService.change(tx, { productId: targetId, branchId, warehouseId: input.warehouseId, targetQuantity: Math.max(net, 0), valuation: { kind: 'AVERAGE' }, movementType: 'STOCK_COUNT', userId: user.userId, reason: 'CSV import branch count', referenceType: 'PRODUCT_IMPORT', referenceId: draft.id });
              }
              await recordMissing(targetId, Math.max(-net, 0));
            } else {
              await BranchStockService.open(tx, { productId: targetId, branchId, warehouseId: input.warehouseId, quantity: Math.max(net, 0), userId: user.userId, reason: 'CSV import opening count' });
              await recordMissing(targetId, Math.max(-net, 0));
              summary.openingCounts += 1;
            }
          }
        } else if (inventoryAction === 'RECONCILE' && branchTotals.has(targetId)) {
          const net = branchTotals.get(targetId)!;
          branchTotals.delete(targetId);
          const current = await tx.productBranchStock.findUnique({ where: { productId_branchId: { productId: targetId, branchId } } });
          if (!current?.openedAt && !current?.quantity && existing.unassignedQuantity > 0) await placeOldStock();
          const result = await BranchStockService.change(tx, { productId: targetId, branchId, warehouseId: input.warehouseId, targetQuantity: Math.max(net, 0), valuation:{kind:'AVERAGE'}, movementType: 'STOCK_COUNT', userId: user.userId, reason: 'CSV import inventory reconciliation', referenceType: 'PRODUCT_IMPORT', referenceId: draft.id });
          if (result.changed) summary.reconciled += 1;
          // The same file again must not report the same shortage twice.
          if (net < 0) {
            const open = await tx.stockException.aggregate({ where: { productId: targetId, branchId, kind: 'MISSING', status: 'OPEN' }, _sum: { quantity: true } });
            await recordMissing(targetId, Math.max(-net - (open._sum.quantity ?? 0), 0));
          }
        }
        } catch (error) {
          // Name the row, so the app can show the problem beside the product.
          if (error instanceof AppError && !error.message.startsWith('Row ')) throw new AppError(`Row ${row.rowNumber}: ${error.message}`, error.statusCode, error.code);
          throw error;
        }

        await writeServiceAudit({
          recordType: ServiceAuditRecordType.PRODUCT,
          recordId: targetId,
          action: ServiceAuditAction.UPDATE_DETAILS,
          changedById: user.userId,
          changedByName: actor.fullName,
          changedByUsername: actor.username,
          reason: 'Product merged from CSV import',
          beforeValues: importProductSnapshot(existing, null),
          afterValues: importProductSnapshot(updated, externalCode),
          requestId: context.requestId,
          ipAddress: context.ipAddress,
        }, tx);
        // Only a row that sets the stock records its shortage: a merge that keeps the
        // current stock (importing the same file again) adds no second Missing entry.
        if (inventoryAction === 'OPENING') await recordMissing(targetId);
        summary.merged += 1;
        items.push({ rowNumber: row.rowNumber, action, productId: targetId });
      }

      const committed = { importId: id, summary, items, ...(unlinked.length && { unlinked }) };
      await tx.productImport.update({
        where: { id },
        data: {
          status: 'COMMITTED',
          decisions: input.decisions as unknown as Prisma.InputJsonValue,
          result: committed as unknown as Prisma.InputJsonValue,
          committedById: user.userId,
          committedAt: new Date(),
        },
      });
      return committed;
      // Bounded bulk write: accounting capture runs in this same transaction.
    }, { timeoutMs: 120_000 });
    return result;
  }
}

async function findDraft(id: string) {
  const draft = await prisma.productImport.findUnique({ where: { id } });
  if (!draft) throw new NotFoundError('Product import not found');
  return draft;
}

function assertDraft(draft: ImportDraft) {
  if (draft.status !== 'DRAFT') throw new AppError('This product import has already been committed', 409, 'PRODUCT_IMPORT_COMMITTED');
}

async function buildPreview(draft: ImportDraft, client: DbClient = prisma as unknown as DbClient) {
  const rows = (draft.rows as unknown as DraftRow[]).map(({ edit, ...row }) => {
    const original = { name: row.description, brand: productImportRowBrand(row, ALL_PRODUCT_IMPORT_BRANDS), model: row.externalCode };
    const values = { ...original, brand: productImportRowBrand(row, draft.brand), ...edit };
    values.brand = values.brand || null;
    const editedFields = (['name', 'brand', 'model'] as const).filter(key =>
      edit?.[key] !== undefined && values[key] !== (key === 'brand' ? productImportRowBrand(row, draft.brand) : original[key]));
    return {
      ...row, original, editedFields, description: values.name, brand: values.brand, model: values.model,
      issues: edit?.name ? row.issues.filter(issue => !issue.startsWith('Product description')) : row.issues,
      productType: row.productType === undefined ? detectProductCategory(row.description) : row.productType,
    };
  });
  const mappings = draft.categoryMappings as Record<string, string | null>;
  const codes = [...new Set(rows.map((row) => normalizeExternalCode(row.externalCode)))];
  const categoryIds = [...new Set(Object.values(mappings).filter((value): value is string => Boolean(value)))];
  const [identifiers, products, categories, previous] = await Promise.all([
    client.productExternalIdentifier.findMany({
      where: { sourceSystem: draft.sourceSystem, normalizedCode: { in: codes } },
      include: { product: { select: productMatchSelect } },
    }),
    // The whole catalogue: fuzzy matching needs names, not only exact codes.
    // A shop catalogue is a few thousand rows; only match fields are read.
    client.product.findMany({ select: productMatchSelect }),
    categoryIds.length ? client.category.findMany({ where: { id: { in: categoryIds } }, select: { id: true, name: true, parentId: true, isActive: true, _count: { select: { children: true } }, parent: { select: { name: true, isActive: true, parent: { select: { name: true, isActive: true } } } } } }) : [],
    client.productImport.findFirst({ where: { fileHash: draft.fileHash, status: 'COMMITTED', id: { not: draft.id } }, orderBy: { committedAt: 'desc' }, select: { id: true, committedAt: true } }),
  ]);
  const productById = new Map<string, MatchProduct>((products as MatchProduct[]).map((product) => [product.id, product]));
  identifiers.forEach((identifier) => { if (!productById.has(identifier.product.id)) productById.set(identifier.product.id, identifier.product); });
  // Only imports that actually left a code on another product carry this field.
  const alternatives = new Map<string, Set<string>>();
  if (identifiers.length) {
    const history = await client.productImport.findMany({
      where: { sourceSystem: draft.sourceSystem, status: 'COMMITTED', result: { path: ['unlinked'], not: Prisma.AnyNull } },
      select: { result: true },
    });
    for (const entry of history) {
      const saved = entry.result as { unlinked?: Array<{ externalCode: string; productId: string }> };
      for (const item of saved?.unlinked ?? []) {
        const key = normalizeExternalCode(item.externalCode);
        const ids = alternatives.get(key) ?? new Set<string>();
        ids.add(item.productId);
        alternatives.set(key, ids);
      }
    }
  }
  const catalogue = new MatchIndex([...productById.values()].map((product) => ({ subject: { code: product.model, name: product.name, brand: product.brand }, value: product })));
  const rowBrands = new Map(rows.map((row) => [row.rowNumber, row.brand]));
  const rowSubject = (row: typeof rows[number]) => ({ code: row.model, name: row.description, brand: rowBrands.get(row.rowNumber) ?? null });
  const fileIndex = new MatchIndex(rows.map((row) => ({ subject: rowSubject(row), value: row })));

  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const firstRowByCode = new Map<string, typeof rows[number]>();
  const distinctModels = new Set<string>();
  const codeCounts = new Map<string, number>();
  rows.forEach((row) => {
    const code = normalizeExternalCode(row.externalCode);
    codeCounts.set(code, (codeCounts.get(code) ?? 0) + 1);
    const first = firstRowByCode.get(code);
    if (first && normalizeText(first.model) !== normalizeText(row.model)) distinctModels.add(code);
    if (!firstRowByCode.has(code)) firstRowByCode.set(code, row);
  });

  const matchedIds = new Set<string>();
  const analysed = rows.map((row) => {
    const brand = rowBrands.get(row.rowNumber) ?? null;
    const subject = rowSubject(row);
    const normalizedCode = normalizeExternalCode(row.externalCode);
    const conflicts: ProductImportConflict[] = [];
    const matches = new Map<string, { product: MatchProduct; result: MatchResult }>();
    const differentFrom: ProductImportLookAlike[] = [];

    if ((codeCounts.get(normalizedCode) ?? 0) > 1) conflicts.push({ kind: 'FILE_CODE', message: 'This code appears more than once in the CSV' });
    for (const identifier of identifiers.filter((item) => item.normalizedCode === normalizedCode)) {
      matches.set(identifier.product.id, { product: productById.get(identifier.product.id)!, result: { bucket: 'SAME', similarity: 1, reasons: ['This import code is already attached to the product'] } });
      conflicts.push({ kind: 'EXTERNAL_CODE', productId: identifier.product.id, message: 'This external code is already attached to a product' });
    }
    for (const id of alternatives.get(normalizedCode) ?? []) {
      const product = productById.get(id);
      if (product && !matches.has(id)) matches.set(id, { product, result: {
        bucket: 'POSSIBLE', similarity: 0, reasons: ['Previously imported separately with this CSV code'],
      } });
    }
    for (const { value: product } of catalogue.candidates(subject)) {
      if (matches.has(product.id)) continue;
      const result = classifyMatch(subject, { code: product.model, name: product.name, brand: product.brand });
      const sameName = normalizeText(product.name) === normalizeText(row.description);
      const sameModel = normalizeText(product.model) === normalizeText(row.model);
      if (result.bucket === 'SAME') {
        matches.set(product.id, { product, result });
        const bothBrands = Boolean(normalizeText(product.brand) && normalizeText(brand));
        conflicts.push(bothBrands
          ? { kind: 'MODEL', productId: product.id, message: 'A product with the same brand and model already exists' }
          : { kind: 'LIKELY_SAME', productId: product.id, message: 'A product with the same model already exists' });
      } else if (result.bucket === 'DIFFERENT' && sameName && sameModel) {
        // Same name and model under another brand: never merged automatically,
        // but the admin must look at it before creating a second product.
        matches.set(product.id, { product, result: { ...result, bucket: 'POSSIBLE' } });
        conflicts.push({ kind: 'NAME_MODEL', productId: product.id, message: 'A product with the same name and model already exists' });
      } else if (result.bucket === 'POSSIBLE') {
        matches.set(product.id, { product, result });
        conflicts.push({ kind: 'POSSIBLE', productId: product.id, message: `Possibly the same as ${product.name}` });
      } else if (result.bucket === 'DIFFERENT') {
        differentFrom.push({ productId: product.id, label: `${displayModel(product)} — ${product.name}`, reasons: result.reasons });
      }
    }

    const similarRows: ProductImportSimilarRow[] = [];
    for (const { value: other } of fileIndex.candidates(subject)) {
      if (other.rowNumber === row.rowNumber || normalizeExternalCode(other.externalCode) === normalizedCode) continue;
      const result = classifyMatch(subject, rowSubject(other));
      if (result.bucket === 'SAME' || result.bucket === 'POSSIBLE') {
        similarRows.push({ rowNumber: other.rowNumber, externalCode: other.externalCode, description: other.description, brand: rowBrands.get(other.rowNumber) ?? null, bucket: result.bucket, reasons: result.reasons });
        conflicts.push({ kind: 'FILE_SIMILAR', rowNumber: other.rowNumber, message: result.bucket === 'SAME' ? `Same model as CSV row ${other.rowNumber} (${other.externalCode})` : `Possibly the same as CSV row ${other.rowNumber} (${other.externalCode})` });
      } else if (result.bucket === 'DIFFERENT') {
        differentFrom.push({ rowNumber: other.rowNumber, label: `CSV row ${other.rowNumber} — ${other.externalCode}`, reasons: result.reasons });
      }
    }

    const group = productCategoryGroup(row);
    const mappingKey = Object.prototype.hasOwnProperty.call(mappings, `row:${row.rowNumber}`) ? `row:${row.rowNumber}` : group.key;
    const hasMapping = Object.prototype.hasOwnProperty.call(mappings, mappingKey);
    const categoryId = hasMapping ? mappings[mappingKey] : undefined;
    const issues = [...row.issues];
    if (!hasMapping) conflicts.push({ kind: 'CATEGORY', message: `Choose a category mapping for ${group.path ?? group.label}` });
    if (categoryId) {
      const category = categoryById.get(categoryId);
      if (!category) issues.push('Mapped category no longer exists');
      else if (!category.isActive || category.parent?.isActive === false || category.parent?.parent?.isActive === false) issues.push('Mapped category is inactive');
      else if (!category.parentId || category._count.children > 0) issues.push('Choose a category inside a family, not the family itself');
      else if (group.family && ![category.parent?.name, category.parent?.parent?.name].some(name => normalizeText(name) === normalizeText(group.family))) issues.push(`This category must belong to ${group.family}`);
    }
    const matchList = [...matches.values()].map(({ product, result }) => {
      matchedIds.add(product.id);
      return { product, result };
    });
    return { row, brand, issues, categoryId, conflicts, matchList, similarRows, differentFrom: differentFrom.slice(0, 5) };
  });

  const openingBalances = matchedIds.size ? await client.stockMovement.findMany({
    where: { productId: { in: [...matchedIds] }, movementType: StockMovementType.OPENING_BALANCE },
    select: { productId: true },
  }) : [];
  const openingSet = new Set(openingBalances.map((item) => item.productId));
  const inWarehouses = matchedIds.size ? await client.warehouseStock.findMany({
    where: { productId: { in: [...matchedIds] }, quantity: { gt: 0 } },
    select: { productId: true, branchId: true, warehouseId: true, quantity: true },
  }) : [];

  const previewRows: ProductImportPreviewRow[] = analysed.map(({ row, brand, issues, categoryId, conflicts, matchList, similarRows, differentFrom }) => {
    const matches: ProductImportMatch[] = matchList.map(({ product, result }) => ({
      id: product.id,
      sku: product.sku,
      name: product.name,
      model: product.model,
      brand: product.brand,
      isActive: product.isActive,
      trackStock: product.trackStock,
      stockQuantity: product.stockQuantity,
      hasOpeningBalance: openingSet.has(product.id),
      unassignedQuantity: product.unassignedQuantity ?? 0,
      branchStock: (product.branchStock ?? []).map((stock) => {
        const warehouses = inWarehouses.filter((row) => row.productId === product.id && row.branchId === stock.branchId).map((row) => ({ id: row.warehouseId, quantity: row.quantity }));
        return { branchId: stock.branchId, quantity: stock.quantity, counted: Boolean(stock.openedAt) || stock.quantity > 0, ...(warehouses.length && { warehouses }) };
      }),
      bucket: result.bucket === 'SAME' ? 'SAME' : 'POSSIBLE',
      reasons: result.reasons,
      similarity: result.similarity,
    }));
    const same = matches.filter((match) => match.bucket === 'SAME');
    const matchBucket: ProductImportMatchBucket = same.length || similarRows.some((item) => item.bucket === 'SAME') ? 'SAME'
      : matches.length || similarRows.length ? 'POSSIBLE'
      : differentFrom.length ? 'DIFFERENT' : 'NEW';
    const firstWithCode = firstRowByCode.get(normalizeExternalCode(row.externalCode));
    const earlierSame = similarRows.find((item) => item.bucket === 'SAME' && item.rowNumber < row.rowNumber);
    const code = normalizeExternalCode(row.externalCode);
    const sharedCode = alternatives.has(code) || distinctModels.has(code) || ((codeCounts.get(code) ?? 0) > 1 && conflicts.some(c => c.kind === 'EXTERNAL_CODE'));
    const suggestedDecision: ProductImportSuggestedDecision | null = sharedCode ? null :
      firstWithCode && firstWithCode.rowNumber !== row.rowNumber && brandKey(rowBrands.get(firstWithCode.rowNumber)) === brandKey(brand)
        ? { action: 'COMBINE', targetRowNumber: firstWithCode.rowNumber }
        : same.length === 1 ? { action: 'MERGE', targetProductId: same[0].id, inventoryAction: 'OPEN_BRANCH' }
        : earlierSame ? { action: 'COMBINE', targetRowNumber: earlierSame.rowNumber }
        : same.length > 1 ? null
        : matches.length || similarRows.length ? { action: 'CREATE' }
        : null;
    const uniqueIssues = [...new Set(issues)];
    return {
      ...row,
      brand,
      productType: row.productType,
      issues: uniqueIssues,
      categoryId,
      conflicts: uniqueConflicts(conflicts),
      matches,
      similarRows,
      differentFrom,
      matchBucket,
      sharedCode,
      suggestedDecision,
      costMissing: row.costUsd == null,
      quantityFixable: uniqueIssues.length > 0 && uniqueIssues.every((issue) => issue === QUANTITY_ISSUE),
      status: uniqueIssues.length ? 'INVALID' : conflicts.length ? 'CONFLICT' : 'READY',
    };
  });

  const bucketCount = (bucket: ProductImportMatchBucket) => previewRows.filter((row) => row.matchBucket === bucket).length;
  return {
    id: draft.id,
    fileName: draft.fileName,
    fileHash: draft.fileHash,
    sourceSystem: draft.sourceSystem,
    brand: draft.brand,
    status: draft.status,
    layout: (rows[0]?.layout ?? 'REPORT') as ProductImportLayout,
    createdAt: draft.createdAt.toISOString(),
    updatedAt: draft.updatedAt?.toISOString(),
    committedAt: draft.committedAt?.toISOString() ?? null,
    categoryMappings: mappings,
    families: [...new Set(rows.map((row) => row.family))],
    categoryGroups: [...new Map(rows.map((row) => { const group = productCategoryGroup(row); return [group.key, group] as const; })).values()],
    previousCommittedImport: previous ? { id: previous.id, committedAt: previous.committedAt?.toISOString() ?? null } : null,
    counts: {
      total: previewRows.length,
      ready: previewRows.filter((row) => row.status === 'READY').length,
      conflicts: previewRows.filter((row) => row.status === 'CONFLICT').length,
      invalid: previewRows.filter((row) => row.status === 'INVALID').length,
      quantity: previewRows.reduce((sum, row) => sum + row.quantity, 0),
      // M9: rows with a negative quantity, and their units, that become Missing entries.
      missing: previewRows.filter((row) => (row.missingQuantity ?? 0) > 0).length,
      missingUnits: previewRows.reduce((sum, row) => sum + (row.missingQuantity ?? 0), 0),
      costMissing: previewRows.filter((row) => row.costMissing).length,
      needsReview: previewRows.filter((row) => /review/i.test(row.reviewStatus ?? '')).length,
      buckets: { same: bucketCount('SAME'), possible: bucketCount('POSSIBLE'), different: bucketCount('DIFFERENT'), new: bucketCount('NEW') },
    },
    rows: previewRows,
    result: draft.result,
  };
}

const productMatchSelect = {
  id: true, sku: true, name: true, model: true, brand: true, isActive: true, trackStock: true, stockQuantity: true, unassignedQuantity: true,
  branchStock: { select: { branchId: true, quantity: true, openedAt: true } },
} as const;
type MatchProduct = Prisma.ProductGetPayload<{ select: typeof productMatchSelect }>;

async function checkStockSnapshots(tx: DbClient, branchId: string, decisions: CommitProductImportInput['decisions'], warehouseId?: string) {
  const writes = decisions.filter(d => d.action === 'MERGE' && d.inventoryAction && d.inventoryAction !== 'KEEP');
  if (!writes.length) return;
  const products = await tx.product.findMany({
    where: { id: { in: [...new Set(writes.map(d => d.targetProductId!))] } },
    select: { id: true, unassignedQuantity: true, branchStock: { where: { branchId }, select: { branchId: true, quantity: true, openedAt: true } } },
  });
  const byId = new Map(products.map(product => [product.id, product]));
  // A move changes what a warehouse holds and not the branch total, so it is compared by itself.
  const held = new Map(warehouseId && writes.some(d => d.expectedStock?.warehouseQuantity !== undefined)
    ? (await tx.warehouseStock.findMany({ where: { warehouseId, productId: { in: [...byId.keys()] } }, select: { productId: true, quantity: true } })).map(row => [row.productId, row.quantity])
    : []);
  const changedRows = writes.flatMap(decision => {
    const product = byId.get(decision.targetProductId!);
    const stock = product?.branchStock?.find(row => row.branchId === branchId);
    const current = { branchId, quantity: stock?.quantity ?? 0, counted: Boolean(stock?.openedAt || stock?.quantity), unassignedQuantity: product?.unassignedQuantity ?? 0 };
    const expected = decision.expectedStock;
    if (product && expected && expected.branchId === branchId && expected.quantity === current.quantity &&
        expected.unassignedQuantity === current.unassignedQuantity && expected.counted === current.counted &&
        (!warehouseId || expected.warehouseQuantity === undefined || expected.warehouseQuantity === (held.get(decision.targetProductId!) ?? 0))) return [];
    return [{ rowNumber: decision.rowNumber, expected, current: product ? current : null }];
  });
  if (changedRows.length) throw new AppError(
    'Stock changed. Review rows ' + changedRows.map(row => row.rowNumber).join(', ') + ' before importing again.',
    409, 'IMPORT_STOCK_CHANGED', { changedRows }
  );
}

async function assertCreateAvailable(sourceSystem: string, normalizedCode: string, brand: string | null, model: string, tx: DbClient) {
  await assertModelAvailable(brand, model, tx);
  const identifier = await tx.productExternalIdentifier.findUnique({
    where: { sourceSystem_normalizedCode: { sourceSystem, normalizedCode } },
    select: { product: { select: { id: true, model: true } } },
  });
  return identifier?.product;
}

async function assertModelAvailable(brand: string | null, model: string, tx: DbClient) {
  const product = await tx.product.findFirst({ where: { brand: brand === null ? null : { equals: brand, mode: 'insensitive' }, model: { equals: model, mode: 'insensitive' } }, select: { id: true } });
  if (product) throw new AppError('The model already exists for this brand. Review the import again.', 409, 'PRODUCT_IMPORT_STALE');
}

async function attachExternalIdentifier(productId: string, draft: ImportDraft, externalCode: string, normalizedCode: string, tx: DbClient) {
  const existing = await tx.productExternalIdentifier.findUnique({ where: { sourceSystem_normalizedCode: { sourceSystem: draft.sourceSystem, normalizedCode } } });
  if (existing) {
    if (existing.productId !== productId) throw new AppError('The external code belongs to another product', 409, 'PRODUCT_IMPORT_CODE_CONFLICT');
    return existing;
  }
  return tx.productExternalIdentifier.create({ data: { productId, sourceSystem: draft.sourceSystem, externalCode, normalizedCode, importId: draft.id } });
}

async function attachCombinedCodes(productId: string, draft: ImportDraft, codes: string[] | undefined, tx: DbClient) {
  for (const code of codes ?? []) await attachExternalIdentifier(productId, draft, code.trim(), normalizeExternalCode(code), tx);
}

function importProductSnapshot(product: { id: string; sku: string; name: string; model: string; brand: string | null; categoryId: string | null; stockQuantity: number }, externalCode: string | null): Prisma.InputJsonObject {
  return { id: product.id, sku: product.sku, name: product.name, model: product.model, brand: product.brand, categoryId: product.categoryId, stockQuantity: product.stockQuantity, externalCode };
}

function unresolved(row: Pick<ProductImportPreviewRow, 'rowNumber'>, message: string) {
  return new AppError(`Row ${row.rowNumber}: ${message}`, 409, 'PRODUCT_IMPORT_UNRESOLVED');
}

function normalizeSourceSystem(value: string) {
  return value.trim().replace(/\s+/g, '-').toLocaleLowerCase('en-US');
}

function normalizeText(value: string | null | undefined) {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
}

function uniqueConflicts(conflicts: ProductImportConflict[]) {
  const seen = new Set<string>();
  return conflicts.filter((conflict) => {
    const key = `${conflict.kind}:${conflict.productId ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
