import { useMemo, useState, type ReactNode } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { useQuery } from '@tanstack/react-query';
import { View, useWindowDimensions } from 'react-native';
import { Camera, ChevronDown } from 'lucide-react-native';
import { getBrands, getCategories } from '../api/catalog-api';
import { useLookup } from '../lookup/useLookup';
import { AppInput } from '../components/AppInput';
import { buildCategoryTree, categoryLabel } from '../lookup/category-tree';
import { CategoryPicker } from '../lookup/CategoryPicker';
import { OptionList } from '../lookup/OptionList';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet, PrimaryButton } from '../kit';
import { prepareExpensePhoto } from '../funds/expense-photo';
import type { ProductForm } from './product-model';

/** A field that opens a sheet with its own virtualised list (brands, categories). */
function PickerField({ label, current, testID, children }: {
  label: string; current: string; testID: string; children: (close: () => void) => ReactNode;
}) {
  const colors = useColors();
  const { height } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-2">
      <Text className="font-sans-semibold text-sm text-foreground">{label}</Text>
      <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`${label}, ${current || 'none'}`} onPress={() => setOpen(true)}
        className="min-h-14 flex-row items-center gap-2 rounded-2xl border border-border bg-card px-4 py-2 active:bg-muted">
        <Text className="min-w-0 flex-1 text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>{current || 'None'}</Text>
        <ChevronDown size={18} color={colors.foreground} />
      </Pressable>
      {/* Not scrollable: the list inside scrolls itself. */}
      <BottomSheet title={label} visible={open} onClose={() => setOpen(false)} scrollable={false}>
        {open ? <View style={{ height: Math.round(height * 0.6) }}>{children(() => setOpen(false))}</View> : null}
      </BottomSheet>
    </View>
  );
}

/** Name, model, barcode, brand, category and price: shared by "add" and "edit". */
export function ProductFields({ form, onChange }: { form: ProductForm; onChange: (form: ProductForm) => void }) {
  const { client, key } = useLookup();
  const brands = useQuery({ queryKey: key('brands'), queryFn: () => getBrands(client) });
  const categories = useQuery({ queryKey: key('categories'), queryFn: () => getCategories(client) });
  const brandOptions = useMemo(() => (brands.data ?? []).map((brand) => ({ value: brand.canonical, label: brand.canonical })), [brands.data]);
  // Every active category a product can be put in, with or without products yet; no counts here.
  const categoryTree = useMemo(() => buildCategoryTree(categories.data ?? [], { assignableOnly: true }), [categories.data]);
  // The saved category may be inactive or now have children, so it is not in the tree: read it from the full list.
  const categoryText = !form.categoryId
    ? ''
    : categoryTree.byId.has(form.categoryId)
      ? categoryLabel(categoryTree, form.categoryId)
      : categories.data
        ? (categories.data.find((category) => category.id === form.categoryId)?.path ?? 'Unknown category')
        : 'Loading…';
  const set = (field: 'name' | 'model' | 'barcode' | 'price' | 'brand' | 'categoryId') => (value: string) =>
    onChange({ ...form, [field]: value });
  return (
    <>
      <AppInput label="Name" required testID="product-name" value={form.name} onChangeText={set('name')} />
      <AppInput label="Model" required testID="product-model" value={form.model} onChangeText={set('model')} />
      <AppInput label="Barcode" testID="product-barcode" autoCapitalize="characters" autoCorrect={false} value={form.barcode} onChangeText={set('barcode')} />
      <PickerField label="Brand" testID="product-brand" current={form.brand}>
        {(close) => (
          <OptionList label="Brand" options={brandOptions} value={form.brand} noneLabel="None" allowNew
            onSelect={(value) => { set('brand')(value); close(); }} />
        )}
      </PickerField>
      <PickerField label="Category" testID="product-category" current={categoryText}>
        {(close) => (
          <CategoryPicker tree={categoryTree} value={form.categoryId} mode="assign" noneLabel="None"
            onSelect={(value) => { set('categoryId')(value); close(); }} />
        )}
      </PickerField>
      <AppInput label="Price (USD)" testID="product-price" keyboardType="decimal-pad" value={form.price} onChangeText={set('price')} />
    </>
  );
}

/** Take a product photo, shrunk to a JPEG of 2 MB or less. */
export function PhotoButton({ label, onPhoto, onError }: { label: string; onPhoto: (uri: string) => void; onError: (message: string) => void }) {
  const take = async () => {
    onError('');
    try {
      const access = await ImagePicker.requestCameraPermissionsAsync();
      if (!access.granted) return onError('Allow camera access to photograph the product');
      const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
      if (result.canceled || !result.assets[0]) return;
      onPhoto(await prepareExpensePhoto(result.assets[0]));
    } catch (failure) {
      onError(failure instanceof Error ? failure.message : 'Could not add the photo');
    }
  };
  return <PrimaryButton testID="product-photo" label={label} icon={Camera} variant="outline" onPress={() => void take()} />;
}
