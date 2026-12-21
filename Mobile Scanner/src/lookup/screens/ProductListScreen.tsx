import { useCallback, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { FlatList, RefreshControl, View, useWindowDimensions } from 'react-native';
import { BarChart3, ClipboardList, LayoutGrid, List, MoreHorizontal, PackageOpen, PackagePlus, ScanLine, Tag } from 'lucide-react-native';
import type { ProductRead } from '@shared/lookup-contracts';
import { countProducts, getBrands, getCategories, getCategoryCounts, listProducts, type ProductSort } from '../../api/catalog-api';
import { reportName } from '../../reports/reports-hub';
import { scanLookup } from '../../api/products-api';
import { useLookup, useLookupPages } from '../useLookup';
import { useDebouncedSearch } from '../FilterControls';
import { SearchBar } from '../../components/SearchBar';
import { ProductCard, ProductRow } from './ProductRow';
import { buildCategoryTree, categoryLabel } from '../category-tree';
import { CategoryPicker } from '../CategoryPicker';
import { OptionList } from '../OptionList';
import { Text } from '../../components/ui/text';
import { Pressable } from '../../ui/Pressable';
import { useColors } from '../../theme/ThemeProvider';
import { cn } from '../../lib/utils';
import { cloudMode } from '../../offline/cloud-mode';
import { refreshFromUser } from '../../offline/sync-status';
import {
  EntityRowSkeleton,
  FilterSheet,
  InlineError,
  KpiStrip,
  QuickActionSheet,
  StatusChips,
  activeFilterCount,
  type QuickAction,
} from '../../kit';
import { TransfersTile } from '../../transfers/TransferParts';
import { ExceptionsTile } from '../../exceptions/ExceptionParts';
import { useCanAddProducts } from '../../products/useCanAddProducts';
import { chipFromParam, sortOptions, stockChips, type StockChip } from '../../stock/stock-model';
import { useFeature } from '../../navigation/useFeature';

const sheetDefaults = { brand: '', category: '', sort: 'name' };

/**
 * Stock hub: Low / Out tiles, a search with a scan button,
 * status chips (filtered by the PC), a Brand / Category / Sort sheet, and a
 * list or photo grid. Scan is the main action; Count, Receive and the
 * low-stock report sit in the ⋯ menu.
 */
export function ProductListScreen() {
  const { client, key, session } = useLookup(),
    router = useRouter(),
    available = useFeature(),
    colors = useColors();
  const { width } = useWindowDimensions();
  const cloud = session.mode === 'cloud';
  const adding = useCanAddProducts();
  // Home's "Low stock" row opens this list filtered (?stock=LOW_STOCK).
  const params = useLocalSearchParams<{ stock?: string }>();
  const [search, setSearch] = useState(''),
    term = useDebouncedSearch(search),
    [chip, setChip] = useState<StockChip>(chipFromParam(params.stock, cloud)),
    [values, setValues] = useState(sheetDefaults),
    [sheet, setSheet] = useState(false),
    [menu, setMenu] = useState(false),
    [grid, setGrid] = useState(false),
    [scanError, setScanError] = useState(''),
    [costOnly, setCostOnly] = useState(false),
    [openBranches, setOpenBranches] = useState<string | null>(null),
    // Brands and categories load when the filter sheet is first opened, not with the list.
    [filtersSeen, setFiltersSeen] = useState(false);
  // Cost is admin only: staff never see the filter or the flag.
  const admin = session.user?.role === 'ADMIN';
  const filters = {
    search: term,
    brand: values.brand,
    categoryId: values.category,
    isActive: true,
    stockStatus: cloud || chip === 'all' ? undefined : chip,
    costMissing: admin && costOnly ? (true as const) : undefined,
  };
  const sortBy = (cloud ? 'name' : values.sort) as ProductSort;
  const products = useLookupPages(key('products', { ...filters, sortBy }), (page) => listProducts(client, filters, page, sortBy), session.can('stock'));
  const items = products.data?.pages.flatMap((page) => page.items) ?? [];
  const brands = useQuery({ queryKey: key('brands'), queryFn: () => getBrands(client), enabled: filtersSeen, staleTime: 5 * 60_000 });
  const categories = useQuery({ queryKey: key('categories'), queryFn: () => getCategories(client), enabled: filtersSeen, staleTime: 5 * 60_000 });
  // The phone counts its own active products per category; on Wi-Fi the PC's /categories carries counts.
  const categoryCounts = useQuery({ queryKey: key('category-counts'), queryFn: () => getCategoryCounts(client), enabled: filtersSeen && cloud, staleTime: 5 * 60_000 });
  const categoryTree = useMemo(
    () => buildCategoryTree(categories.data ?? [], { counts: categoryCounts.data?.counts, uncategorized: categoryCounts.data?.uncategorized, hideEmpty: true }),
    [categories.data, categoryCounts.data]
  );
  const brandOptions = useMemo(
    () => (brands.data ?? []).map((brand) => ({ value: brand.canonical, label: brand.canonical, count: brand.productCount })),
    [brands.data]
  );
  // Tiles show the PC's stock counts; costs stay on the admin desktop.
  const low = useQuery({ queryKey: key('product-count', { status: 'LOW_STOCK' }), queryFn: () => countProducts(client, 'LOW_STOCK'), enabled: !cloud, staleTime: 60_000 });
  const out = useQuery({ queryKey: key('product-count', { status: 'OUT_OF_STOCK' }), queryFn: () => countProducts(client, 'OUT_OF_STOCK'), enabled: !cloud, staleTime: 60_000 });


  const columns = width >= 600 ? 3 : 2;
  const listWidth = Math.min(width, 760) - 32;
  const cardWidth = (listWidth - 10 * (columns - 1)) / columns;
  const selectedBranchId = session.branch.selected?.id ?? null;
  const branchNames = useMemo(() => Object.fromEntries(session.branch.branches.map((branch) => [branch.id, branch.name])), [session.branch.branches]);
  // Stable callbacks: a memoised row only redraws when its own props change.
  const openProduct = useCallback((id: string) => router.push({ pathname: '/(tabs)/stock/product/[id]', params: { id } }), [router]);
  // One row's branch list is open at a time.
  const toggleBranches = useCallback((id: string) => setOpenBranches((current) => (current === id ? null : id)), []);

  /** A typed or pasted barcode / SKU that the PC knows opens the product directly. */
  const submitSearch = async () => {
    const code = search.trim();
    setScanError('');
    if (!code || /\s/.test(code)) return;
    try {
      const result = await scanLookup(client, code);
      if (result.status === 'FOUND' && result.product)
        router.push({ pathname: '/(tabs)/stock/product/[id]', params: { id: result.product.id } });
    } catch {
      // Not a code the PC knows: the list below already shows the search results.
    }
  };

  const menuActions: QuickAction[] = [
    // New products reach the shop through the cloud pairing; employees may not add them.
    ...(adding.canAdd
      ? [
          { label: 'Add product', icon: PackagePlus, onPress: () => router.push('/(tabs)/stock/product-new') },
        ]
      : []),
    { label: 'Price check', icon: Tag, onPress: () => router.push('/(tabs)/stock/price-check') },
    ...(available('receive') ? [{ label: 'Receive from supplier', icon: PackageOpen, onPress: () => router.push('/(tabs)/stock/receive') }] : []),
    // Counting corrects totals, which the PC allows administrators only (and needs the shop Wi-Fi).
    ...(available('count') ? [{ label: 'Stock count', icon: ClipboardList, onPress: () => router.push('/(tabs)/stock/count') }] : []),
    ...(session.can('reports.read')
      ? [
          {
            label: reportName('low-stock'),
            icon: BarChart3,
            tone: 'neutral' as const,
            onPress: () => router.push({ pathname: '/(tabs)/more/report/[id]', params: { id: 'low-stock' } }),
          },

        ]
      : []),
  ];

  const kpis = [
    ...(!cloud
      ? [
          { key: 'low', label: 'Low', value: low.data === undefined ? (low.isError ? '—' : undefined) : String(low.data), tone: 'warning' as const, active: chip === 'LOW_STOCK', onPress: () => setChip(chip === 'LOW_STOCK' ? 'all' : 'LOW_STOCK') },
          { key: 'out', label: 'Out', value: out.data === undefined ? (out.isError ? '—' : undefined) : String(out.data), tone: 'danger' as const, active: chip === 'OUT_OF_STOCK', onPress: () => setChip(chip === 'OUT_OF_STOCK' ? 'all' : 'OUT_OF_STOCK') },
        ]
      : []),

  ];

  const header = (
    <View className="gap-3 pb-3">
      <View className="flex-row items-center justify-between">
        <Text accessibilityRole="header" className="font-sans-bold text-2xl">
          Stock
        </Text>
        <View className="flex-row gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={grid ? 'Show as list' : 'Show as grid'}
            onPress={() => setGrid((current) => !current)}
            className="h-11 w-11 items-center justify-center rounded-full border border-border bg-card active:bg-muted"
          >
            {grid ? <List size={20} color={colors.foreground} /> : <LayoutGrid size={20} color={colors.foreground} />}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="More stock actions"
            onPress={() => setMenu(true)}
            className="h-11 w-11 items-center justify-center rounded-full border border-border bg-card active:bg-muted"
          >
            <MoreHorizontal size={20} color={colors.foreground} />
          </Pressable>
        </View>
      </View>
      {kpis.length ? <KpiStrip items={kpis} /> : null}
      <TransfersTile />
      <ExceptionsTile />
      <View className="flex-row items-center gap-2">
        <View className="min-w-0 flex-1">
          <SearchBar
            label="Search products"
            placeholder="Name, model or barcode"
            value={search}
            onChangeText={setSearch}
            onSubmitEditing={() => void submitSearch()}
          />
        </View>
        <Pressable
          testID="search-scan"
          accessibilityRole="button"
          accessibilityLabel="Scan a barcode"
          onPress={() => router.push('/scan')}
          className="h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 active:bg-brand-100"
        >
          <ScanLine size={22} color={colors['brand-700']} />
        </Pressable>
      </View>
      {scanError ? <InlineError message={scanError} /> : null}
      <StatusChips<StockChip>
        chips={stockChips(cloud)}
        value={chip}
        onChange={setChip}
        onFilter={() => {
          setFiltersSeen(true);
          setSheet(true);
        }}
        activeFilters={activeFilterCount(values, sheetDefaults)}
      />
      {admin ? (
        <Pressable
          testID="cost-missing-filter"
          accessibilityRole="button"
          accessibilityState={{ selected: costOnly }}
          onPress={() => setCostOnly(!costOnly)}
          className={cn('self-start rounded-full border px-3 py-1.5', costOnly ? 'border-red-300 bg-red-50' : 'border-border bg-card')}
        >
          <Text className={cn('text-[13px]', costOnly ? 'font-sans-semibold text-red-700' : 'text-muted-foreground')}>Cost missing</Text>
        </Pressable>
      ) : null}
    </View>
  );

  return (
    <View className="flex-1 bg-background">
      <FlatList<ProductRead>
        key={grid ? `grid-${columns}` : 'list'}
        data={items}
        numColumns={grid ? columns : 1}
        columnWrapperStyle={grid ? { gap: 10 } : undefined}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="px-4 pt-4 pb-28"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center', gap: grid ? 10 : 0 }}
        ListHeaderComponent={header}
        initialNumToRender={10}
        maxToRenderPerBatch={8}
        windowSize={7}
        extraData={openBranches}
        renderItem={({ item, index }) =>
          grid ? (
            <ProductCard item={item} width={cardWidth} admin={admin} selectedBranchId={selectedBranchId} branchNames={branchNames} onOpen={openProduct} />
          ) : (
            <ProductRow
              item={item}
              first={index === 0}
              last={index === items.length - 1}
              admin={admin}
              selectedBranchId={selectedBranchId}
              branchNames={branchNames}
              expanded={openBranches === item.id}
              onOpen={openProduct}
              onToggle={toggleBranches}
            />
          )
        }
        ListEmptyComponent={
          products.isPending ? (
            <View className="overflow-hidden rounded-2xl border border-border">
              <EntityRowSkeleton count={5} />
            </View>
          ) : products.isError ? (
            <InlineError message={products.error?.message ?? 'Products not loaded'} onRetry={() => void products.refetch()} />
          ) : (
            <Text className="py-10 text-center text-sm text-muted-foreground">No products match</Text>
          )
        }
        ListFooterComponent={
          products.isFetchNextPageError ? (
            <View className="pt-3">
              <InlineError message="More not loaded" onRetry={() => void products.fetchNextPage()} />
            </View>
          ) : products.isFetchingNextPage ? (
            <View className="pt-3">
              <EntityRowSkeleton count={1} />
            </View>
          ) : null
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (products.hasNextPage && !products.isFetchingNextPage) void products.fetchNextPage();
        }}
        refreshControl={
          <RefreshControl
            refreshing={products.isRefetching && !products.isFetchingNextPage}
            tintColor={colors.primary}
            onRefresh={() =>
              void (async () => {
                if (cloudMode()) await refreshFromUser();
                await Promise.all([products.refetch(), low.refetch(), out.refetch()]);
              })()
            }
          />
        }
      />
      <Pressable
        testID="stock-scan"
        accessibilityRole="button"
        accessibilityLabel="Scan"
        onPress={() => router.push('/scan')}
        style={{ position: 'absolute', right: 16, bottom: 20 }}
        className="h-14 flex-row items-center gap-2 rounded-full bg-primary px-5 shadow-lg active:bg-brand-700"
      >
        <ScanLine size={20} color={colors['primary-foreground']} />
        <Text className="font-sans-bold text-base text-primary-foreground">Scan</Text>
      </Pressable>
      <FilterSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        values={values}
        defaults={sheetDefaults}
        onApply={(next) => setValues(next as typeof sheetDefaults)}
        sections={[
          ...(cloud ? [] : [{ key: 'sort', title: 'Sort by', options: sortOptions }]),
          {
            key: 'brand',
            title: 'Brand',
            options: [],
            picker: {
              valueLabel: (value) => value || 'Any',
              render: ({ value, onSelect }) =>
                brands.isPending ? <EntityRowSkeleton count={4} /> : <OptionList label="Brand" options={brandOptions} value={value} onSelect={onSelect} noneLabel="Any brand" />,
            },
          },
          {
            key: 'category',
            title: 'Category',
            options: [],
            picker: {
              valueLabel: (value) => categoryLabel(categoryTree, value),
              render: ({ value, onSelect }) =>
                categories.isPending ? <EntityRowSkeleton count={4} /> : <CategoryPicker tree={categoryTree} value={value} onSelect={onSelect} mode="filter" />,
            },
          },
        ]}
      >
        {brands.isError || categories.isError ? (
          <InlineError
            message="Filter options not loaded"
            onRetry={() => {
              void brands.refetch();
              void categories.refetch();
            }}
          />
        ) : null}
      </FilterSheet>
      <QuickActionSheet visible={menu} onClose={() => setMenu(false)} title="Stock" actions={menuActions} />
    </View>
  );
}
