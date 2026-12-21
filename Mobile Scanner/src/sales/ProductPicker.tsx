import { useState } from 'react';
import { productCode } from '../lib/product-code';
import type { ProductRead } from '@shared/lookup-contracts';
import { listProducts } from '../api/catalog-api';
import { useLookup, useLookupPages } from '../lookup/useLookup';
import { LookupList } from '../lookup/LookupList';
import { SearchBar } from '../components/SearchBar';
import { ListRow } from '../components/ListRow';
import { MoneyText } from '../components/MoneyText';
import { productBranchQuantities } from '../stock/stock-model';
import { useDebouncedSearch } from '../lookup/FilterControls';
/** The selected branch's quantity when the phone holds it; otherwise the total it has, said so. */
function stockText(row: ProductRead, branchId: string | undefined | null) {
  const here = productBranchQuantities(row)?.find((branch) => branch.branchId === branchId)?.quantity;
  return here !== undefined ? `In stock: ${here}` : `Total stock: ${row.stockQuantity}`;
}
export function ProductPicker({ onSelect }: { onSelect: (product: ProductRead) => void }) {
  const { client, key, scope } = useLookup();
  const [search, setSearch] = useState(''),
    term = useDebouncedSearch(search);
  const query = useLookupPages(key('order-product-picker', { search: term }), (page) =>
    listProducts(client, { search: term, isActive: true }, page)
  );
  return (
    <LookupList
      title="Add a product"
      query={query}
      itemKey={(row) => row.id}
      header={
        <SearchBar
          label="Search order products"
          value={search}
          onChangeText={setSearch}
          placeholder="Name, model or barcode"
        />
      }
      renderItem={(row) => (
        <ListRow
          title={productCode(row) || row.name}
          subtitle={`${row.name} · ${stockText(row, scope.branchId)}`}
          trailing={
            <MoneyText
              value={row.pricing?.cashPrice ?? row.netPrice ?? row.price ?? ''}
              currency={row.priceCurrency}
            />
          }
          onPress={() => onSelect(row)}
        />
      )}
    />
  );
}
