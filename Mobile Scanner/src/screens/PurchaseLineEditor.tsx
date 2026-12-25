import { useEffect, useState } from 'react';
import { productCode } from '../lib/product-code';
import { TextInput, View } from 'react-native';
import { ChevronDown, Package, Search, Trash2 } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import { HcApiError, AuthedClient } from '../api/hc-client';
import {
  PurchaseCurrency,
  PurchaseProduct,
  searchPurchaseProducts,
} from '../api/supplier-purchases-api';
import { AppInput } from '../components/AppInput';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { BottomSheet, ChoiceChip, EntityRow, EntityRowSkeleton, InlineError, RowGroup } from '../kit';
import { CheckRow } from './CheckRow';
import { lineIssue, lineSubtotal, moneyText, PurchaseLineDraft } from './supplier-purchase-form';

import { PlaceField } from '../stock/PlaceField';
import type { Places } from '../stock/places-model';

interface PurchaseLineEditorProps {
  line: PurchaseLineDraft;
  index: number;
  currency: PurchaseCurrency;
  receiveStock: boolean;
  /** The product's places in this branch, when the line receives stock. */
  places?: Places | null;
  usedProductIds: ReadonlySet<string>;
  client: AuthedClient;
  onSessionInvalid: () => Promise<void>;
  onChange: (line: PurchaseLineDraft) => void;
  onRemove: () => void;
  canRemove: boolean;
}

export function PurchaseLineEditor({
  line,
  index,
  currency,
  receiveStock,
  places,
  usedProductIds,
  client,
  onSessionInvalid,
  onChange,
  onRemove,
  canRemove,
}: PurchaseLineEditorProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [searchRetry, setSearchRetry] = useState(0);
  const [products, setProducts] = useState<PurchaseProduct[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const issue = lineIssue(line, currency, receiveStock);
  const subtotal = lineSubtotal(line, currency);

  useEffect(() => {
    if (!pickerOpen) return;
    let active = true;
    setProducts(null);
    setSearchError(null);
    const timer = setTimeout(() => {
      void searchPurchaseProducts(client, search.trim())
        .then((rows) => {
          if (active) setProducts(rows);
        })
        .catch(async (error: unknown) => {
          if (!active) return;
          if (error instanceof HcApiError && error.kind === 'UNAUTHORIZED')
            await onSessionInvalid();
          else
            setSearchError(
              error instanceof HcApiError ? error.message : 'Could not search products'
            );
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, onSessionInvalid, pickerOpen, search, searchRetry]);

  const update = (values: Partial<PurchaseLineDraft>) => onChange({ ...line, ...values });
  const select = (product: PurchaseProduct) => {
    update({ product, unitPrice: line.unitPrice || '' });
    setPickerOpen(false);
  };

  const colors = useColors();
  return (
    <View className="gap-3 rounded-2xl border border-border bg-card p-3">
      <View className="flex-row items-center justify-between">
        <Text className="font-sans-bold text-sm">{`Line ${index + 1}`}</Text>
        {canRemove ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove line ${index + 1}`}
            onPress={onRemove}
            className="h-11 w-11 items-center justify-center rounded-full active:bg-muted"
          >
            <Trash2 size={18} color={colors['red-600']} />
          </Pressable>
        ) : null}
      </View>
      <View className="flex-row gap-2">
        <ChoiceChip label="Product" selected={line.kind === 'EXISTING_PRODUCT'} onPress={() => update({ kind: 'EXISTING_PRODUCT', description: '', amount: '' })} />
        <ChoiceChip label="Description only" selected={line.kind === 'MANUAL'} onPress={() => update({ kind: 'MANUAL', product: null, unitPrice: '' })} />
      </View>

      {line.kind === 'EXISTING_PRODUCT' ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={line.product ? `${line.product.name}, change product` : 'Choose product'}
            onPress={() => setPickerOpen(true)}
            className="min-h-14 flex-row items-center gap-3 rounded-xl border border-border px-3 py-2 active:bg-muted"
          >
            <Package size={20} color={colors['slate-500']} />
            <View className="min-w-0 flex-1">
              <Text numberOfLines={2} className="font-sans-semibold text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                {line.product ? line.product.name : 'Choose product'}
              </Text>
              {line.product ? (
                <Text className="text-xs text-muted-foreground">{`${productCode(line.product)} · stock ${line.product.stockQuantity}`}</Text>
              ) : null}
            </View>
            <ChevronDown size={18} color={colors['slate-500']} />
          </Pressable>
          <View className="flex-row gap-3">
            <View className="flex-1">
              <AppInput label="Quantity" value={line.quantity} onChangeText={(quantity) => update({ quantity })} keyboardType="number-pad" />
            </View>
            <View className="flex-1">
              <AppInput label={`Unit cost (${currency})`} value={line.unitPrice} onChangeText={(unitPrice) => update({ unitPrice })} keyboardType="decimal-pad" />
            </View>
          </View>
          {places ? <PlaceField places={places} value={line.warehouseId ?? ''} label="Put in" onChange={(warehouseId) => update({ warehouseId: warehouseId || undefined })} /> : null}
        </>
      ) : (
        <>
          <AppInput label="Description" value={line.description} onChangeText={(description) => update({ description })} maxLength={500} />
          <AppInput label={`Amount (${currency})`} value={line.amount} onChangeText={(amount) => update({ amount })} keyboardType="decimal-pad" />
        </>
      )}

      <View className="flex-row items-center justify-between gap-3">
        <View className="flex-1">
          <CheckRow checked={line.priceIncludesVat} label="Price includes VAT" onPress={() => update({ priceIncludesVat: !line.priceIncludesVat })} />
        </View>
        <Text className="font-sans-bold text-sm" style={{ fontVariant: ['tabular-nums'] }}>
          {subtotal === null ? '—' : formatMoney(moneyText(subtotal, currency), currency)}
        </Text>
      </View>
      {issue ? (
        <View className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2">
          <Text className="text-xs text-amber-800">{issue}</Text>
        </View>
      ) : null}

      <BottomSheet visible={pickerOpen} onClose={() => setPickerOpen(false)} title="Choose product">
        <View className="gap-3">
          <View className="h-12 flex-row items-center gap-2 rounded-2xl bg-muted px-3">
            <Search size={18} color={colors['slate-500']} />
            <TextInput
              maxFontSizeMultiplier={FONT_SCALE_CAP}
              accessibilityLabel="Search name, model or barcode"
              value={search}
              onChangeText={setSearch}
              autoCorrect={false}
              placeholder="Name, model or barcode"
              placeholderTextColor={colors['slate-400']}
              className="h-full flex-1 text-base text-foreground"
            />
          </View>
          {searchError ? <InlineError message={searchError} onRetry={() => setSearchRetry((value) => value + 1)} /> : null}
          {!products && !searchError ? (
            <RowGroup>
              <EntityRowSkeleton count={3} />
            </RowGroup>
          ) : null}
          {products?.length === 0 ? <Text className="py-6 text-center text-sm text-muted-foreground">No products found</Text> : null}
          {products?.length ? (
            <View className="overflow-hidden rounded-2xl border border-border">
              {products.map((product, row) => {
                const unavailable =
                  usedProductIds.has(product.id) ||
                  (product.priceCurrency ?? 'USD') !== currency ||
                  (receiveStock && (!product.trackStock || product.notInInventory));
                return (
                  <View key={product.id} className={row ? 'border-t border-border' : undefined} style={{ opacity: unavailable ? 0.45 : 1 }}>
                    <EntityRow
                      icon={Package}
                      name={product.name}
                      meta={unavailable ? `${productCode(product)} · Unavailable` : productCode(product)}
                      onPress={unavailable ? undefined : () => select(product)}
                    />
                  </View>
                );
              })}
            </View>
          ) : null}
        </View>
      </BottomSheet>
    </View>
  );
}
