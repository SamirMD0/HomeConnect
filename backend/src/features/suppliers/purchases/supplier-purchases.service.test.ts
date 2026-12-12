import { Currency, Prisma, PricingCalculationMode, PricingRoundingMode, Role, SupplierPurchaseLineKind, SupplierTransactionDirection, SupplierTransactionType } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { stock } = vi.hoisted(() => ({ stock: { open: vi.fn() } }));
vi.mock('../../inventory/branch-stock.service', async importOriginal => ({ ...await importOriginal<typeof import('../../inventory/branch-stock.service')>(), BranchStockService: { ...(await importOriginal<typeof import('../../inventory/branch-stock.service')>()).BranchStockService, writeBranch: (scope: { mode: string; branchIds: string[] }) => { if (scope.mode !== 'single') throw new Error('Select a branch'); return scope.branchIds[0]; }, open: stock.open } }));

const tx = { id: 'tx', user: { findUnique: vi.fn() },ledgerAccount:{findUnique:vi.fn()} };
const {
  suppliersRepository, transactionsRepository, purchasesRepository, inventoryRepository,
  productsRepository, receiving, audits, adminVerification, sku, taxRepository, exchangeRates,
} = vi.hoisted(() => ({
  suppliersRepository: { findById: vi.fn() },
  transactionsRepository: { create: vi.fn() },
  purchasesRepository: { createLine: vi.fn(), findById: vi.fn(), findByIdempotencyKey: vi.fn(), listForSupplier: vi.fn(), findReceiptMatches: vi.fn() },
  inventoryRepository: { findProduct: vi.fn(), createMovement: vi.fn() },
  productsRepository: { create: vi.fn(), update: vi.fn(), findById: vi.fn(), findByBarcode: vi.fn(), findActiveDefaultPricingPreset: vi.fn() },
  receiving: { postSupplierReceiving: vi.fn(), assertReceivingDateNotFuture: vi.fn() },
  audits: { writeSupplierAudit: vi.fn(), writeServiceAudit: vi.fn() },
  adminVerification: { verifyAdminPassword: vi.fn() },
  sku: { generateProductSku: vi.fn() },
  taxRepository: { requireEffectiveProfile: vi.fn() },
  exchangeRates: { snapshotFor: vi.fn() },
}));

vi.mock('../suppliers/suppliers.repository', () => ({ SuppliersRepository: suppliersRepository }));
vi.mock('../transactions/supplier-transactions.repository', () => ({ SupplierTransactionsRepository: transactionsRepository }));
vi.mock('./supplier-purchases.repository', () => ({ SupplierPurchasesRepository: purchasesRepository }));
vi.mock('../../inventory/inventory.repository', () => ({ InventoryRepository: inventoryRepository }));
vi.mock('../../service/products/products.repository', () => ({ ProductsRepository: productsRepository }));
vi.mock('../../inventory/receiving/supplier-receivings.service', () => receiving);
vi.mock('../audit/supplier-audit', () => ({ writeSupplierAudit: audits.writeSupplierAudit }));
vi.mock('../../service/audit/service-audit', () => ({ writeServiceAudit: audits.writeServiceAudit }));
vi.mock('../../../lib/admin-verification', () => adminVerification);
vi.mock('../../service/products/product-sku', () => sku);
vi.mock('../../tax/tax.repository', () => ({ TaxRepository: taxRepository }));
vi.mock('../../financial/exchange-rates/exchange-rates.service', () => ({ ExchangeRatesService: exchangeRates }));
vi.mock('../../financial/infrastructure/transaction', () => ({
  runFinancialTransaction: vi.fn((operation: (client: unknown) => unknown) => operation(tx)),
}));

import { SupplierPurchasesService } from './supplier-purchases.service';
const phase3bScope = { mode: 'single' as const, branchIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] };
vi.mock('../../branches/parent-branch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../branches/parent-branch')>()),
  assertRecordInScope: vi.fn().mockResolvedValue('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
}));


const admin = { userId: '11111111-1111-4111-8111-111111111111', role: Role.ADMIN };
const context = { requestId: 'req-1', ipAddress: '127.0.0.1' };
const supplierId = '22222222-2222-4222-8222-222222222222';
const productId = '33333333-3333-4333-8333-333333333333';
const transactionId = '44444444-4444-4444-8444-444444444444';
const receivingId = '55555555-5555-4555-8555-555555555555';
const itemId = '66666666-6666-4666-8666-666666666666';
const preset = {
  id: '77777777-7777-4777-8777-777777777777', name: 'Automatic retail', productType: null,
  expensePercent: new Decimal(0), profitPercent: new Decimal(10), discountBufferPercent: new Decimal(0),
  installmentMarkupPercent: new Decimal(0), downPaymentPercent: new Decimal(100), defaultInstallmentMonths: 1,
  calculationMode: PricingCalculationMode.SIMPLE, roundingMode: PricingRoundingMode.NONE,
  isDefault: false, isActive: true, notes: null, archivedAt: null, archivedReason: null,
  createdById: admin.userId, updatedById: null, createdAt: new Date(), updatedAt: new Date(),
};

const pricingProduct = (overrides: Record<string, unknown> = {}) => ({
  id: productId, sku: 'HC-000042', name: 'TCL AC 1.5HP', model: 'A1', barcode: null, brand: null,
  price: null, discount: null, costPrice: new Decimal('200.00'), priceCurrency: Currency.USD,
  taxProfileId: null, priceIncludesVat: true, pricingPresetId: null, pricingPreset: null,
  useCustomPricing: false, installmentEnabled: false, customExpensePercent: null, customProfitPercent: null,
  customDiscountBufferPercent: null, customInstallmentMarkupPercent: null, customDownPaymentPercent: null,
  customInstallmentMonths: null, customCalculationMode: null, labelBarcodeSource: 'AUTO', isActive: true,
  notes: null, imageUrl: null, trackStock: true, stockQuantity: 4, lowStockThreshold: null,
  specifications: null, specificationNotes: null, createdById: admin.userId, updatedById: null,
  createdAt: new Date(), updatedAt: new Date(), ...overrides,
});

const today = () => new Date().toISOString().slice(0, 10);
const productLine = (overrides = {}) => ({ kind: 'EXISTING_PRODUCT' as const, productId, quantity: 3, unitPrice: '210.00', ...overrides });
const purchase = (overrides: Record<string, unknown> = {}) => ({
  receiptNumber: 'INV-2291',
  transactionDate: today(),
  description: 'TCL AC purchase',
  reference: null,
  notes: null,
  receiveStock: true,
  amountOverride: null,
  amountOverrideReason: null,
  lines: [productLine()],
  ...overrides,
});

describe('SupplierPurchasesService.create', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.BUSINESS_TIMEZONE = 'Asia/Beirut';
    tx.user.findUnique.mockResolvedValue({ fullName: 'Owner', username: 'owner' });
    suppliersRepository.findById.mockResolvedValue({ id: supplierId, name: 'TCL Distributor', branchId: phase3bScope.branchIds[0], isActive: true });
    inventoryRepository.findProduct.mockResolvedValue({ id: productId, sku: 'HC-000042', name: 'TCL AC 1.5HP', isActive: true, trackStock: true, stockQuantity: 4, lowStockThreshold: null, costPrice: '200.00', taxProfileId: null, priceCurrency: Currency.USD });
    productsRepository.update.mockResolvedValue({});
    productsRepository.findById.mockResolvedValue(pricingProduct());
    productsRepository.findActiveDefaultPricingPreset.mockResolvedValue(null);
    exchangeRates.snapshotFor.mockResolvedValue(new Decimal(1));
    receiving.postSupplierReceiving.mockResolvedValue({ receivingId, itemIdByProductId: new Map([[productId, itemId]]) });
    transactionsRepository.create.mockResolvedValue({ id: transactionId });
    purchasesRepository.createLine.mockResolvedValue({});
    purchasesRepository.findByIdempotencyKey.mockResolvedValue(null);
    purchasesRepository.findById.mockResolvedValue({
      id: transactionId, amount: '630.00', transactionDate: new Date('2026-08-15T00:00:00.000Z'),
      supplierReceiving: null, purchaseLines: [],
    });
    taxRepository.requireEffectiveProfile.mockResolvedValue({ code: 'LB_ZERO', taxRate: { ratePercent: '0.000' } });
  });

  it.each([false,true])('includes non-reclaimable VAT in stock cost exactly once (quoted price includes VAT: %s)',async priceIncludesVat=>{
    taxRepository.requireEffectiveProfile.mockResolvedValue({code:'LB_STANDARD',taxRate:{ratePercent:'11.000'}});
    await SupplierPurchasesService.create(supplierId,purchase({lines:[productLine({quantity:2,unitPrice:priceIncludesVat?'111.00':'100.00',priceIncludesVat})]}),admin,context,phase3bScope);
    expect(receiving.postSupplierReceiving.mock.calls[0][0].items[0].valuation.costUsd.toFixed(6)).toBe('222.000000');
    expect(transactionsRepository.create.mock.calls[0][0].amount.toFixed(2)).toBe('222.00');
    expect(purchasesRepository.createLine.mock.calls[0][0].vatAmount.toFixed(2)).toBe('22.00');
    expect(purchasesRepository.createLine.mock.calls[0][0].priceIncludesVat).toBe(priceIncludesVat);
  });
  it('saves the selected non-stock expense leaf and refuses an inactive expense mapping',async()=>{
    const ledgerAccountId='99999999-9999-4999-8999-999999999999';
    tx.ledgerAccount.findUnique.mockResolvedValue({id:ledgerAccountId,isActive:true,isPostable:true,isControl:false,accountClass:6});
    await SupplierPurchasesService.create(supplierId,purchase({receiveStock:false,lines:[{kind:'MANUAL',description:'Mapped service',amount:'100',ledgerAccountId}]}),admin,context,phase3bScope);
    expect(purchasesRepository.createLine.mock.calls[0][0].ledgerAccountId).toBe(ledgerAccountId);
    tx.ledgerAccount.findUnique.mockResolvedValue({id:ledgerAccountId,isActive:false,isPostable:true,isControl:false,accountClass:6});
    await expect(SupplierPurchasesService.create(supplierId,purchase({receiveStock:false,lines:[{kind:'MANUAL',description:'Mapped service',amount:'100',ledgerAccountId}]}),admin,context,phase3bScope)).rejects.toThrow(/expense|مصروف/);
  });

  it('posts one receiving and one debt for the line total, linking each stock line to the item that moved it', async () => {
    await SupplierPurchasesService.create(supplierId, purchase(), admin, context, phase3bScope);

    expect(receiving.postSupplierReceiving).toHaveBeenCalledTimes(1);
    const [receivingInput, receivingTx, receivingScope] = receiving.postSupplierReceiving.mock.calls[0];
    expect({ ...receivingInput, items: receivingInput.items.map((line: {productId: string; quantity: number; valuation: {kind: string; costUsd: Decimal}}) => ({
      ...line, valuation: { ...line.valuation, costUsd: line.valuation.costUsd.toFixed(6) },
    })) }).toEqual(expect.objectContaining({
      supplier: expect.objectContaining({ id: supplierId }),
      referenceNumber: 'INV-2291',
      items: [{ productId, quantity: 3, valuation: {kind: 'PURCHASE', costUsd: '630.000000'} }],
      userId: admin.userId,
    }));
    expect(receivingTx).toBe(tx);
    expect(receivingScope).toEqual(phase3bScope);

    expect(transactionsRepository.create).toHaveBeenCalledWith(expect.objectContaining({
      supplierId,
      supplierReceivingId: receivingId,
      type: SupplierTransactionType.SUPPLIER_DEBT,
      direction: SupplierTransactionDirection.INCREASE_OWED,
      receiptNumber: 'INV-2291',
      amountOverride: false,
    }), tx);
    expect(transactionsRepository.create.mock.calls[0][0].amount.toFixed(2)).toBe('630.00');

    expect(purchasesRepository.createLine).toHaveBeenCalledWith(expect.objectContaining({
      kind: SupplierPurchaseLineKind.PRODUCT, productId, quantity: 3, receivingItemId: itemId, position: 0,
    }), tx);
  });

  it('snapshots mixed standard, zero-rated, and exempt classifications and uses DEFAULT for an unassigned product', async () => {
    const zeroProfileId = '77777777-7777-4777-8777-777777777777';
    const exemptProfileId = '88888888-8888-4888-8888-888888888888';
    taxRepository.requireEffectiveProfile
      .mockResolvedValueOnce({ code: 'LB_STANDARD', taxRate: { ratePercent: '11.000' } })
      .mockResolvedValueOnce({ code: 'LB_ZERO', taxRate: { ratePercent: '0.000' } })
      .mockResolvedValueOnce({ code: 'EXEMPT', taxRate: { ratePercent: '0.000' } });
    await SupplierPurchasesService.create(supplierId, purchase({
      receiveStock: false,
      lines: [
        productLine({ quantity: 1, unitPrice: '100.00' }),
        { kind: 'MANUAL', description: 'Zero-rated line', amount: '25.00', taxProfileId: zeroProfileId },
        { kind: 'MANUAL', description: 'Exempt classification fixture', amount: '30.00', taxProfileId: exemptProfileId },
      ],
    }), admin, context, phase3bScope);

    expect(taxRepository.requireEffectiveProfile.mock.calls[0][0]).toBeNull();
    expect(taxRepository.requireEffectiveProfile.mock.calls[1][0]).toBe(zeroProfileId);
    expect(taxRepository.requireEffectiveProfile.mock.calls[2][0]).toBe(exemptProfileId);
    expect(transactionsRepository.create.mock.calls[0][0].amount.toFixed(2)).toBe('166.00');
    expect(purchasesRepository.createLine.mock.calls[0][0]).toMatchObject({ taxCodeSnapshot: 'LB_STANDARD' });
    expect(purchasesRepository.createLine.mock.calls[0][0].vatAmount.toFixed(2)).toBe('11.00');
    expect(purchasesRepository.createLine.mock.calls[1][0]).toMatchObject({ taxCodeSnapshot: 'LB_ZERO' });
    expect(purchasesRepository.createLine.mock.calls[1][0].vatAmount.toFixed(2)).toBe('0.00');
    expect(purchasesRepository.createLine.mock.calls[2][0]).toMatchObject({ taxCodeSnapshot: 'EXEMPT' });
    expect(purchasesRepository.createLine.mock.calls[2][0].vatAmount.toFixed(2)).toBe('0.00');
  });

  it('returns the original purchase for an exact replay and rejects a changed replay', async () => {
    const idempotencyKey = 'supplier-purchase-replay-key';
    purchasesRepository.findByIdempotencyKey.mockResolvedValue({
      id: transactionId,
      idempotencyKey,
      supplierId,
      receiptNumber: 'INV-2291',
      transactionDate: new Date(`${today()}T00:00:00.000Z`),
      description: 'TCL AC purchase',
      reference: null,
      notes: null,
      amount: '630.00',
      amountOverride: false,
      amountOverrideReason: null,
      supplierReceivingId: receivingId,
      createdById: admin.userId,
      supplierReceiving: null,
      purchaseLines: [{
        kind: SupplierPurchaseLineKind.PRODUCT,
        productId,
        description: 'TCL AC 1.5HP · HC-000042',
        quantity: 3,
        unitPrice: '210.00',
        lineTotal: '630.00',
        taxRateSnapshot: new Prisma.Decimal('0.000'),
        taxCodeSnapshot: 'LB_ZERO',
        unitPriceExVat: '210.00',
        vatAmount: '0.00',
        lineTotalIncVat: '630.00',
        receivingItemId: itemId,
        priceIncludesVat:false,
        product: { id: productId },
      }],
      audits: [{ afterValues: { paidAmount: '0.00', paymentReference: null } }],
    });

    const replay = await SupplierPurchasesService.create(
      supplierId,
      purchase({ idempotencyKey }),
      admin,
      context, phase3bScope
    );
    expect(replay.id).toBe(transactionId);
    expect(transactionsRepository.create).not.toHaveBeenCalled();
    expect(receiving.postSupplierReceiving).not.toHaveBeenCalled();

    await expect(SupplierPurchasesService.create(supplierId,purchase({idempotencyKey,lines:[productLine({priceIncludesVat:true})]}),admin,context,phase3bScope)).rejects.toMatchObject({code:'PAYMENT_IDEMPOTENCY_CONFLICT'});

    await expect(SupplierPurchasesService.create(
      supplierId,
      purchase({ idempotencyKey, lines: [productLine({ quantity: 4 })] }),
      admin,
      context, phase3bScope
    )).rejects.toMatchObject({ statusCode: 409, code: 'PAYMENT_IDEMPOTENCY_CONFLICT' });
  });

  it('keeps stock writing inside the shared receiving function and never touches quantities itself', async () => {
    await SupplierPurchasesService.create(supplierId, purchase(), admin, context, phase3bScope);
    // The only movement this service may write itself is a quick-add opening
    // count; a purchase of an existing product must write none.
    expect(inventoryRepository.createMovement).not.toHaveBeenCalled();
  });

  it('creates no receiving at all for a manual-description purchase', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({
      lines: [{ kind: 'MANUAL', description: 'Delivery to shop', amount: '25.00' }],
    }), admin, context, phase3bScope);

    expect(receiving.postSupplierReceiving).not.toHaveBeenCalled();
    expect(transactionsRepository.create).toHaveBeenCalledWith(expect.objectContaining({ supplierReceivingId: null }), tx);
    expect(purchasesRepository.createLine).toHaveBeenCalledWith(expect.objectContaining({
      kind: SupplierPurchaseLineKind.MANUAL, productId: null, quantity: null, unitPrice: null, receivingItemId: null,
    }), tx);
    expect(productsRepository.update).not.toHaveBeenCalled();
  });

  it('updates cost from an unreceived PRODUCT line and writes one product audit', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({ receiveStock: false }), admin, context, phase3bScope);

    expect(productsRepository.update).toHaveBeenCalledWith(productId, {
      costPrice: expect.objectContaining({}), updatedById: admin.userId,
    }, tx);
    expect(productsRepository.update.mock.calls[0][1].costPrice.toFixed(2)).toBe('210.00');
    expect(audits.writeServiceAudit).toHaveBeenCalledWith(expect.objectContaining({
      recordId: productId,
      action: 'CHANGE_PRICE',
      beforeValues: expect.objectContaining({ costPrice: '200.00' }),
      afterValues: expect.objectContaining({
        costPrice: '210.00', costSource: 'SUPPLIER_PURCHASE',
        supplierTransactionId: transactionId, supplierReceivingId: null,
        weightedQuantity: 3, weightedLineCount: 1,
      }),
    }), tx);
  });

  it('uses one 2dp half-up weighted average and one audit for duplicate product lines', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({
      receiveStock: false,
      lines: [productLine({ quantity: 1, unitPrice: '10.00' }), productLine({ quantity: 1, unitPrice: '10.01' })],
    }), admin, context, phase3bScope);

    expect(productsRepository.update).toHaveBeenCalledTimes(1);
    expect(productsRepository.update.mock.calls[0][1].costPrice.toFixed(2)).toBe('10.01');
    const costAudits = audits.writeServiceAudit.mock.calls.filter((call) => call[0].afterValues.costSource === 'SUPPLIER_PURCHASE');
    expect(costAudits).toHaveLength(1);
    expect(costAudits[0][0].afterValues).toMatchObject({ weightedQuantity: 2, weightedLineCount: 2 });
  });

  it('does not write cost or a cost audit when the weighted price is unchanged', async () => {
    productsRepository.findById.mockResolvedValue(pricingProduct({ costPrice: new Decimal('210.00') }));

    await SupplierPurchasesService.create(supplierId, purchase({ receiveStock: false }), admin, context, phase3bScope);

    expect(productsRepository.update).not.toHaveBeenCalled();
    expect(audits.writeServiceAudit).not.toHaveBeenCalled();
  });

  it('updates cost but preserves a stored manual selling price and records that decision', async () => {
    productsRepository.findById.mockResolvedValue(pricingProduct({ price: new Decimal('450.00') }));

    await SupplierPurchasesService.create(supplierId, purchase({ receiveStock: false }), admin, context, phase3bScope);

    expect(productsRepository.update.mock.calls[0][1].costPrice.toFixed(2)).toBe('210.00');
    expect(productsRepository.update.mock.calls[0][1]).not.toHaveProperty('price');
    expect(audits.writeServiceAudit).toHaveBeenCalledWith(expect.objectContaining({
      beforeValues: expect.objectContaining({ sellingPrice: '450.00', sellingPriceSource: 'MANUAL' }),
      afterValues: expect.objectContaining({ sellingPrice: '450.00', sellingPriceSource: 'MANUAL', sellingPriceChanged: false }),
    }), tx);
  });

  it('audits old and new selling prices for an explicitly preset-derived product', async () => {
    productsRepository.findById.mockResolvedValue(pricingProduct({ pricingPresetId: preset.id, pricingPreset: preset }));

    await SupplierPurchasesService.create(supplierId, purchase({ receiveStock: false }), admin, context, phase3bScope);

    expect(audits.writeServiceAudit).toHaveBeenCalledWith(expect.objectContaining({
      beforeValues: expect.objectContaining({ sellingPrice: '220.00', sellingPriceSource: 'PRESET', pricingPreset: { id: preset.id, name: preset.name } }),
      afterValues: expect.objectContaining({ sellingPrice: '231.00', sellingPriceSource: 'PRESET', sellingPriceChanged: true, priceIncludesVat: true }),
    }), tx);
  });

  it('uses LBP whole-unit VAT and cost rounding for an LBP purchase', async () => {
    exchangeRates.snapshotFor.mockResolvedValue(new Decimal('90000'));
    inventoryRepository.findProduct.mockResolvedValue({ ...await inventoryRepository.findProduct(), priceCurrency: Currency.LBP });
    productsRepository.findById.mockResolvedValue(pricingProduct({ priceCurrency: Currency.LBP, costPrice: new Decimal('80000') }));
    taxRepository.requireEffectiveProfile.mockResolvedValue({ code: 'LB_STANDARD', taxRate: { ratePercent: '11.000' } });

    await SupplierPurchasesService.create(supplierId, purchase({
      currency: Currency.LBP, receiveStock: false,
      lines: [productLine({ quantity: 1, unitPrice: '100000', priceIncludesVat: true })],
    }), admin, context, phase3bScope);

    expect(productsRepository.update.mock.calls[0][1].costPrice.toFixed(0)).toBe('100000');
    expect(transactionsRepository.create).toHaveBeenCalledWith(expect.objectContaining({
      currency: Currency.LBP, amount: expect.objectContaining({}), baseAmount: expect.objectContaining({}),
    }), tx);
  });

  it('records a priced debt with no stock movement when the goods have not arrived', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({ receiveStock: false }), admin, context, phase3bScope);

    expect(receiving.postSupplierReceiving).not.toHaveBeenCalled();
    expect(purchasesRepository.createLine).toHaveBeenCalledWith(expect.objectContaining({
      kind: SupplierPurchaseLineKind.PRODUCT, productId, receivingItemId: null,
    }), tx);
  });

  it('sums mixed product and manual lines into one debt amount', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({
      lines: [productLine(), { kind: 'MANUAL', description: 'Freight', amount: '25.50' }],
    }), admin, context, phase3bScope);
    expect(transactionsRepository.create.mock.calls[0][0].amount.toFixed(2)).toBe('655.50');
    expect(purchasesRepository.createLine).toHaveBeenCalledTimes(2);
  });

  it('honours an override total while still storing the line sum on the audit', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({
      amountOverride: '600.00', amountOverrideReason: 'Supplier applied a bulk discount',
    }), admin, context, phase3bScope);

    expect(transactionsRepository.create.mock.calls[0][0].amount.toFixed(2)).toBe('600.00');
    expect(transactionsRepository.create).toHaveBeenCalledWith(expect.objectContaining({
      amountOverride: true, amountOverrideReason: 'Supplier applied a bulk discount',
    }), tx);
    expect(audits.writeSupplierAudit).toHaveBeenCalledWith(expect.objectContaining({
      afterValues: expect.objectContaining({ amount: '600.00', lineSum: '630.00', amountOverride: true }),
    }), tx);
  });

  it('rejects a zero-value purchase rather than posting a debt of nothing', async () => {
    await expect(SupplierPurchasesService.create(supplierId, purchase({
      lines: [productLine({ unitPrice: '0' })],
    }), admin, context, phase3bScope)).rejects.toMatchObject({ statusCode: 400 });
    expect(transactionsRepository.create).not.toHaveBeenCalled();
  });

  it('allows a zero-priced bonus line as long as the purchase total is positive', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({
      lines: [productLine(), { kind: 'MANUAL', description: 'Bonus unit', amount: '0.01' }],
    }), admin, context, phase3bScope);
    expect(transactionsRepository.create).toHaveBeenCalled();
  });

  /**
   * A bill can arrive unpaid, settled on the spot, or part-paid. The debt must
   * always record what was billed; anything settled is a separate payment, so
   * both figures survive and the balance is still direction times amount.
   */
  it('posts only a debt when the bill is left unpaid', async () => {
    await SupplierPurchasesService.create(supplierId, purchase(), admin, context, phase3bScope);
    expect(transactionsRepository.create).toHaveBeenCalledTimes(1);
    expect(transactionsRepository.create.mock.calls[0][0].type).toBe(SupplierTransactionType.SUPPLIER_DEBT);
  });

  it('posts a matching payment when the bill is settled in full', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({ paidAmount: '630.00' }), admin, context, phase3bScope);

    expect(transactionsRepository.create).toHaveBeenCalledTimes(2);
    const [debt, payment] = transactionsRepository.create.mock.calls.map((call) => call[0]);
    expect(debt.type).toBe(SupplierTransactionType.SUPPLIER_DEBT);
    expect(debt.amount.toFixed(2)).toBe('630.00');
    expect(payment).toMatchObject({
      type: SupplierTransactionType.SUPPLIER_PAYMENT,
      direction: SupplierTransactionDirection.DECREASE_OWED,
      receiptNumber: 'INV-2291',
      // The database forbids a payment carrying the receiving link.
      supplierReceivingId: null,
    });
    expect(payment.amount.toFixed(2)).toBe('630.00');
  });

  it('leaves the remainder owed when the bill is part-paid', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({ paidAmount: '200.00' }), admin, context, phase3bScope);

    const [debt, payment] = transactionsRepository.create.mock.calls.map((call) => call[0]);
    expect(debt.amount.toFixed(2)).toBe('630.00');
    expect(payment.amount.toFixed(2)).toBe('200.00');
    expect(audits.writeSupplierAudit).toHaveBeenCalledWith(expect.objectContaining({
      afterValues: expect.objectContaining({ paidAmount: '200.00', remainingOwed: '430.00' }),
    }), tx);
  });

  it('never shrinks the debt to represent a payment', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({ paidAmount: '630.00' }), admin, context, phase3bScope);
    // The bill still says what was billed, so the invoice total stays auditable.
    expect(transactionsRepository.create.mock.calls[0][0].amount.toFixed(2)).toBe('630.00');
  });

  it('refuses to pay more than the bill', async () => {
    await expect(SupplierPurchasesService.create(supplierId, purchase({ paidAmount: '700.00' }), admin, context, phase3bScope))
      .rejects.toThrow('cannot exceed the purchase total');
  });

  it('treats a zero paid amount as unpaid', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({ paidAmount: '0' }), admin, context, phase3bScope);
    expect(transactionsRepository.create).toHaveBeenCalledTimes(1);
  });

  it('measures the payment against an overridden total, not the line sum', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({
      amountOverride: '600.00', amountOverrideReason: 'Bulk discount', paidAmount: '600.00',
    }), admin, context, phase3bScope);
    expect(transactionsRepository.create).toHaveBeenCalledTimes(2);
    expect(transactionsRepository.create.mock.calls[1][0].amount.toFixed(2)).toBe('600.00');
  });

  it('refuses a non-admin before reading anything', async () => {
    await expect(SupplierPurchasesService.create(supplierId, purchase(), { ...admin, role: Role.EMPLOYEE }, context, phase3bScope))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(suppliersRepository.findById).not.toHaveBeenCalled();
  });

  it('refuses an archived or unknown supplier before any write', async () => {
    suppliersRepository.findById.mockResolvedValueOnce({ id: supplierId, name: 'Old', isActive: false });
    await expect(SupplierPurchasesService.create(supplierId, purchase(), admin, context, phase3bScope)).rejects.toMatchObject({ code: 'SUPPLIER_ARCHIVED' });
    suppliersRepository.findById.mockResolvedValueOnce(null);
    await expect(SupplierPurchasesService.create(supplierId, purchase(), admin, context, phase3bScope)).rejects.toMatchObject({ statusCode: 404 });
    expect(transactionsRepository.create).not.toHaveBeenCalled();
    expect(receiving.postSupplierReceiving).not.toHaveBeenCalled();
  });

  it('refuses to receive a product that does not track stock instead of billing it silently', async () => {
    inventoryRepository.findProduct.mockResolvedValueOnce({ id: productId, sku: 'HC-000042', name: 'Install kit', isActive: true, trackStock: false, stockQuantity: 0, lowStockThreshold: null });
    await expect(SupplierPurchasesService.create(supplierId, purchase(), admin, context, phase3bScope)).rejects.toThrow('Stock tracking is disabled');
    expect(transactionsRepository.create).not.toHaveBeenCalled();
    expect(receiving.postSupplierReceiving).not.toHaveBeenCalled();
  });

  it('propagates a receiving failure without writing the ledger', async () => {
    receiving.postSupplierReceiving.mockRejectedValueOnce(Object.assign(new Error('Stock changed'), { code: 'STOCK_CHANGED' }));
    await expect(SupplierPurchasesService.create(supplierId, purchase(), admin, context, phase3bScope)).rejects.toThrow('Stock changed');
    expect(transactionsRepository.create).not.toHaveBeenCalled();
    expect(purchasesRepository.createLine).not.toHaveBeenCalled();
  });
});

describe('SupplierPurchasesService quick add', () => {
  const newProductId = '77777777-7777-4777-8777-777777777777';
  const quickAddLine = { kind: 'NEW_PRODUCT' as const, name: 'TCL AC 2HP', model: 'TAC-24', barcode: null, brand: null, sellingPrice: null, quantity: 2, unitPrice: '300.00' };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.BUSINESS_TIMEZONE = 'Asia/Beirut';
    tx.user.findUnique.mockResolvedValue({ fullName: 'Owner', username: 'owner' });
    suppliersRepository.findById.mockResolvedValue({ id: supplierId, name: 'TCL Distributor', branchId: phase3bScope.branchIds[0], isActive: true });
    sku.generateProductSku.mockResolvedValue('HC-000099');
    productsRepository.findByBarcode.mockResolvedValue(null);
    productsRepository.create.mockResolvedValue({ id: newProductId, sku: 'HC-000099', name: 'TCL AC 2HP', model: 'TAC-24', barcode: null, brand: null, price: null });
    inventoryRepository.findProduct.mockResolvedValue({ id: newProductId, sku: 'HC-000099', name: 'TCL AC 2HP', isActive: true, trackStock: true, stockQuantity: 0, lowStockThreshold: null });
    inventoryRepository.createMovement.mockResolvedValue({ id: 'movement' });
    receiving.postSupplierReceiving.mockResolvedValue({ receivingId, itemIdByProductId: new Map([[newProductId, itemId]]) });
    transactionsRepository.create.mockResolvedValue({ id: transactionId });
    purchasesRepository.createLine.mockResolvedValue({});
    purchasesRepository.findById.mockResolvedValue({ id: transactionId, amount: '600.00', transactionDate: new Date('2026-08-15T00:00:00.000Z'), supplierReceiving: null, purchaseLines: [] });
  });

  it('adds a product without asking for the admin password', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({ lines: [quickAddLine] }), admin, context, phase3bScope);

    expect(adminVerification.verifyAdminPassword).not.toHaveBeenCalled();
    expect(productsRepository.create).toHaveBeenCalled();
  });

  it('writes an observed zero opening count rather than skipping onboarding', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({ lines: [quickAddLine], accountPassword: 'secret' }), admin, context, phase3bScope);

    expect(productsRepository.create).toHaveBeenCalledWith(expect.objectContaining({
      sku: 'HC-000099', name: 'TCL AC 2HP', model: 'TAC-24', trackStock: true, stockQuantity: 0,
    }), tx);
    expect(stock.open).toHaveBeenCalledWith(tx, expect.objectContaining({ productId: newProductId, branchId: phase3bScope.branchIds[0], quantity: 0, userId: admin.userId }));
    // Onboarding must be visible in the product's own audit trail, not only the
    // supplier ledger's.
    expect(audits.writeServiceAudit).toHaveBeenCalledWith(expect.objectContaining({
      recordId: newProductId, afterValues: expect.objectContaining({ trackStock: true, stockQuantity: 0 }),
    }), tx);
  });

  it('onboards the product before the receiving that depends on it', async () => {
    await SupplierPurchasesService.create(supplierId, purchase({ lines: [quickAddLine], accountPassword: 'secret' }), admin, context, phase3bScope);
    expect(stock.open.mock.invocationCallOrder[0])
      .toBeLessThan(receiving.postSupplierReceiving.mock.invocationCallOrder[0]);
  });

  it('refuses a barcode that already belongs to another product', async () => {
    productsRepository.findByBarcode.mockResolvedValueOnce({ id: 'other' });
    await expect(SupplierPurchasesService.create(supplierId, purchase({
      lines: [{ ...quickAddLine, barcode: 'ABC-1234' }], accountPassword: 'secret',
    }), admin, context, phase3bScope)).rejects.toMatchObject({ code: 'PRODUCT_BARCODE_CONFLICT' });
    expect(productsRepository.create).not.toHaveBeenCalled();
  });

});

describe('SupplierPurchasesService.receiptCheck', () => {
  beforeEach(() => vi.clearAllMocks());

  it('warns about a reused receipt number without blocking anything', async () => {
    purchasesRepository.findReceiptMatches.mockResolvedValue([
      { id: transactionId, receiptNumber: 'INV-2291', amount: '630.00', transactionDate: new Date('2026-08-14T00:00:00.000Z'), description: 'TCL AC purchase' },
    ]);
    await expect(SupplierPurchasesService.receiptCheck({ supplierId, receiptNumber: 'INV-2291' }, phase3bScope)).resolves.toMatchObject({
      duplicate: true,
      matches: [expect.objectContaining({ amount: '630.00', transactionDate: '2026-08-14' })],
    });
  });

  it('reports no duplicate when the receipt is new', async () => {
    purchasesRepository.findReceiptMatches.mockResolvedValue([]);
    await expect(SupplierPurchasesService.receiptCheck({ supplierId, receiptNumber: 'INV-1' }, phase3bScope)).resolves.toMatchObject({ duplicate: false, matches: [] });
  });
});
