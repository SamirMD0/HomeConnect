import { useState } from 'react';
import { productCode } from '../lib/product-code';
import { Stack, useRouter } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { ChevronRight, ScanLine } from 'lucide-react-native';
import type { ProductRead } from '@shared/lookup-contracts';
import { formatMoney } from '@shared/money-format';
import { useLookup } from '../lookup/useLookup';
import { ProductImage } from '../components/ui/product-image';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { HeroChips, InlineError, PrimaryButton, StatusPill } from '../kit';
import { BranchPlaceLines } from './PlaceField';
import { ScanPanel } from './ScanPanel';
import { productForCode } from './stock-api';
import { englishMessage } from './stock-logic';
import { shelfPrice, stockPill } from './stock-model';

const KEEP = 10;

/**
 * Price check: the camera stays live; each scan's price and stock dock at
 * the bottom over it (not a modal, so the next scan just works), with
 * "Scan next" to clear it. Cost appears only when the PC sends it (admins).
 */
export function PriceCheckScreen() {
  const { client, scope } = useLookup(),
    router = useRouter(),
    colors = useColors();
  const [results, setResults] = useState<ProductRead[]>([]),
    [showing, setShowing] = useState(false),
    [error, setError] = useState('');

  const onCode = async (code: string) => {
    try {
      const product = await productForCode(client, code);
      setError('');
      setResults((list) => [product, ...list.filter((row) => row.id !== product.id)].slice(0, KEEP));
      setShowing(true);
      return true;
    } catch (failure) {
      setError(englishMessage(failure instanceof Error ? failure.message : 'Lookup failed.'));
      return false;
    }
  };
  const latest = showing ? results[0] : undefined;
  const earlier = results.slice(latest ? 1 : 0);
  const open = (id: string) => router.push({ pathname: '/(tabs)/stock/product/[id]', params: { id } });

  return (
    <>
      <Stack.Screen options={{ title: 'Price check' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-80 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          <ScanPanel onCode={onCode} autoOpen hint="Scan or type a barcode / SKU" />
          {error ? <InlineError message={error} /> : null}
          {earlier.length ? (
            <View className="gap-2">
              <Text className="font-sans-semibold text-sm text-muted-foreground">Earlier</Text>
              <View className="overflow-hidden rounded-2xl border border-border bg-card">
                {earlier.map((product, index) => {
                  const pill = stockPill(product);
                  return (
                    <Pressable
                      key={product.id}
                      accessibilityRole="button"
                      onPress={() => open(product.id)}
                      className={index > 0 ? 'min-h-14 flex-row items-center gap-3 border-t border-border px-3 py-2 active:bg-muted' : 'min-h-14 flex-row items-center gap-3 px-3 py-2 active:bg-muted'}
                    >
                      <ProductImage product={product} size={40} />
                      <Text numberOfLines={1} className="min-w-0 flex-1 text-sm" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                        {product.name}
                      </Text>
                      <Text className="font-sans-bold text-sm" style={{ fontVariant: ['tabular-nums'] }}>
                        {shelfPrice(product) ?? '—'}
                      </Text>
                      <StatusPill label={pill.label} tone={pill.tone} />
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </ScrollView>

        {latest ? (
          <View testID="price-result" className="absolute inset-x-0 bottom-0 gap-3 rounded-t-3xl border border-border bg-card px-5 pb-4 pt-3 shadow-lg">
            <View className="h-1 w-10 self-center rounded-full bg-slate-300" />
            <Pressable accessibilityRole="button" onPress={() => open(latest.id)} className="flex-row items-center gap-3 active:opacity-80">
              <ProductImage product={latest} size={56} />
              <View className="min-w-0 flex-1 gap-0.5">
                <Text numberOfLines={2} className="font-sans-bold text-base" style={{ writingDirection: 'auto', textAlign: 'left' }}>
                  {latest.name}
                </Text>
                <Text numberOfLines={1} className="text-[13px] text-muted-foreground">
                  {[productCode(latest), latest.brand].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <ChevronRight size={20} color={colors['slate-400']} />
            </Pressable>
            <View className="flex-row items-end justify-between gap-3">
              <Text className="font-sans-extrabold text-4xl" style={{ fontVariant: ['tabular-nums'], lineHeight: 44 }}>
                {shelfPrice(latest) ?? '—'}
              </Text>
              <StatusPill label={stockPill(latest).label} tone={stockPill(latest).tone} className="mb-2 px-2.5 py-1" />
            </View>
            {latest.trackStock && scope.branchId ? <BranchPlaceLines productId={latest.id} branchId={scope.branchId} /> : null}
            <HeroChips
              chips={[
                ...(latest.pricing?.monthlyPayment
                  ? [{ label: `${formatMoney(latest.pricing.monthlyPayment, latest.priceCurrency ?? 'USD')}/mo${latest.pricing.installmentMonths ? ` × ${latest.pricing.installmentMonths}` : ''}`, tone: 'brand' as const }]
                  : []),
              ]}
            />
            <PrimaryButton testID="scan-next" label="Scan next" icon={ScanLine} onPress={() => setShowing(false)} />
          </View>
        ) : null}
      </View>
    </>
  );
}
