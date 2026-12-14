import { useState } from 'react';
import * as ImagePicker from 'expo-image-picker';
import { useQuery } from '@tanstack/react-query';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { Camera, ChevronDown } from 'lucide-react-native';
import { getBrands, getCategories } from '../api/catalog-api';
import { useLookup } from '../lookup/useLookup';
import { AppInput } from '../components/AppInput';
import { SearchBar } from '../components/SearchBar';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet, PrimaryButton } from '../kit';
import { prepareExpensePhoto } from '../funds/expense-photo';
import type { ProductForm } from './product-model';

type Option = { value: string; label: string };

/** One value from a searchable sheet of synced names; a brand may also be typed new. */
function PickerField({ label, value, options, allowNew, onChange, testID }: {
  label: string; value: string; options: Option[]; allowNew?: boolean; onChange: (value: string) => void; testID: string;
}) {
  const colors = useColors();
  const { height } = useWindowDimensions();
  const [open, setOpen] = useState(false),
    [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const shown = options.filter((option) => option.label.toLowerCase().includes(term));
  const current = options.find((option) => option.value === value)?.label ?? value;
  const choose = (next: string) => {
    onChange(next);
    setSearch('');
    setOpen(false);
  };
  const row = (key: string, text: string, next: string) => (
    <Pressable key={key} accessibilityRole="button" onPress={() => choose(next)} className="min-h-12 justify-center rounded-xl px-2 active:bg-muted">
      <Text className="text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>{text}</Text>
    </Pressable>
  );
  return (
    <View className="gap-2">
      <Text className="font-sans-semibold text-sm text-foreground">{label}</Text>
      <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`${label}, ${current || 'none'}`} onPress={() => setOpen(true)}
        className="min-h-14 flex-row items-center gap-2 rounded-2xl border border-border bg-card px-4 active:bg-muted">
        <Text className="min-w-0 flex-1 text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>{current || 'None'}</Text>
        <ChevronDown size={18} color={colors.foreground} />
      </Pressable>
      <BottomSheet title={label} visible={open} onClose={() => setOpen(false)}>
        {open ? (
          <View style={{ height: Math.round(height * 0.55) }} className="gap-2">
            <SearchBar value={search} onChangeText={setSearch} placeholder={`Search ${label.toLowerCase()}`} />
            <ScrollView keyboardShouldPersistTaps="handled">
              {row('none', 'None', '')}
              {allowNew && term && !options.some((option) => option.label.toLowerCase() === term) ? row('new', `Add “${search.trim()}”`, search.trim()) : null}
              {shown.map((option) => row(option.value, option.label, option.value))}
            </ScrollView>
          </View>
        ) : null}
      </BottomSheet>
    </View>
  );
}

/** Name, model, barcode, brand, category and price: shared by "add" and "edit". */
export function ProductFields({ form, onChange }: { form: ProductForm; onChange: (form: ProductForm) => void }) {
  const { client, key } = useLookup();
  const brands = useQuery({ queryKey: key('brands'), queryFn: () => getBrands(client) });
  const categories = useQuery({ queryKey: key('categories'), queryFn: () => getCategories(client) });
  const set = (field: 'name' | 'model' | 'barcode' | 'price' | 'brand' | 'categoryId') => (value: string) =>
    onChange({ ...form, [field]: value });
  return (
    <>
      <AppInput label="Name" required testID="product-name" value={form.name} onChangeText={set('name')} />
      <AppInput label="Model" required testID="product-model" value={form.model} onChangeText={set('model')} />
      <AppInput label="Barcode" testID="product-barcode" autoCapitalize="characters" autoCorrect={false} value={form.barcode} onChangeText={set('barcode')} />
      <PickerField label="Brand" testID="product-brand" allowNew value={form.brand} onChange={set('brand')}
        options={(brands.data ?? []).map((brand) => ({ value: brand.canonical, label: brand.canonical }))} />
      <PickerField label="Category" testID="product-category" value={form.categoryId} onChange={set('categoryId')}
        options={(categories.data ?? []).filter((category) => category.isActive).map((category) => ({ value: category.id, label: category.path }))} />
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
