import { downloadCsv, fetchAllRows, toCsv, type ExportColumn } from '../../../components/ui/list-export';
import { productsApi } from '../api/products.api';
import { stockStatusLabel } from '../components/ProductStockBadge';
import type { Product, ProductFilters } from '../types/product.types';

/** The figure the list shows as the cash price: the calculated price, else the manual price after discount. */
const cashPrice = (product: Product) =>
  product.pricing?.pricingAvailable ? product.pricing.cashPrice : product.netPrice ?? product.price;

const stockTotal = (product: Product) => {
  if (!product.trackStock || product.stockStatus === 'NOT_COUNTED') return '';
  return product.stock ? product.stock.total : product.stockQuantity;
};

/** The columns a reader of the list may see: cost, and stock outside a branch, are admin only. */
export function productExportColumns(rows: Product[], canAdmin: boolean): ExportColumn<Product>[] {
  const branches = new Map<string, string>();
  for (const row of rows) for (const branch of row.stock?.branches ?? []) branches.set(branch.branchId, branch.name);

  return [
    { header: 'Code', value: (row) => row.sku, text: true },
    { header: 'Product', value: (row) => row.name },
    { header: 'Model', value: (row) => row.model, text: true },
    { header: 'Brand', value: (row) => row.brand },
    { header: 'Category', value: (row) => row.categoryPath },
    { header: 'Barcode', value: (row) => row.barcode, text: true },
    { header: 'Status', value: (row) => (row.isActive ? 'Active' : 'Archived') },
    { header: 'Stock status', value: (row) => stockStatusLabel(row.stockStatus) },
    { header: 'Total stock', value: stockTotal },
    ...[...branches].map(([branchId, name]): ExportColumn<Product> => ({
      header: name,
      // A branch that has not counted the product has no figure to report.
      value: (row) => {
        const balance = row.trackStock ? row.stock?.branches.find((branch) => branch.branchId === branchId) : undefined;
        return balance?.openedAt ? balance.quantity : '';
      },
    })),
    ...(canAdmin ? [
      { header: 'No branch', value: (row: Product) => (row.trackStock ? row.stock?.unassigned : '') },
      { header: 'In transit', value: (row: Product) => (row.trackStock ? row.stock?.inTransit : '') },
    ] : []),
    { header: 'Price currency', value: (row) => row.priceCurrency ?? 'USD' },
    { header: 'Cash price', value: cashPrice },
    { header: 'List price', value: (row) => row.price },
    { header: 'Installment price', value: (row) => (row.pricing?.pricingAvailable ? row.pricing.installmentPrice : '') },
    ...(canAdmin ? [{ header: 'Cost', value: (row: Product) => row.pricing?.costPrice }] : []),
  ];
}

/** Every product matching the list's filters, in the list's order. Not meant for re-import. */
export async function exportProducts(filters: ProductFilters, canAdmin: boolean): Promise<void> {
  const rows = await fetchAllRows(async (page, pageSize) => {
    const result = await productsApi.list({ ...filters, page, pageSize });
    return { items: result.items, totalPages: result.pagination.totalPages };
  });
  downloadCsv(`products-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(productExportColumns(rows, canAdmin), rows));
}
