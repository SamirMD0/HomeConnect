import { useRef, useState } from 'react';
import { productCode } from '../lib/product-code';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { Printer, Search, X } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { openLocalDb } from '../offline/expo-db';
import { OutboxStatus } from '../offline/OutboxStatus';
import { BottomSheet, DockedBar, InlineError, PrimaryButton } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { ProductPicker } from '../sales/ProductPicker';
import { QuantityStepper } from '../stock/QuantityStepper';
import { ScanPanel } from '../stock/ScanPanel';
import { NeedsCloud } from '../transfers/TransferParts';
import { queuePrintRequest } from './card-actions';
import { KINDS, MAX_COPIES, addProduct, cardSummary, clampCopies, printRequestPayload, removeProduct, type CardProduct, type PrintKind } from './card-model';
import { readProductByCode, readProductsByIds } from './card-store';

/** Scan several products into one print request, as price cards or labels. */
export function BulkPrintScreen() {
  return (
    <NeedsCloud title="Print at shop">
      <Bulk />
    </NeedsCloud>
  );
}

function Bulk() {
  const colors = useColors(),
    { height } = useWindowDimensions();
  const params = useLocalSearchParams<{ ids?: string; kind?: string }>();
  const startIds = (params.ids ?? '').split(',').filter(Boolean);
  const [kind, setKind] = useState<PrintKind>(params.kind === 'LABEL' ? 'LABEL' : 'PRICING_CARD');
  const [list, setList] = useState<CardProduct[]>([]);
  const [copies, setCopies] = useState(1);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string | null>(null);
  const submission = useRef<Submission | null>(null);
  // Scans can arrive faster than a render: they read and write the latest list here.
  const listRef = useRef(list);
  listRef.current = list;
  const update = (next: CardProduct[]) => { listRef.current = next; setList(next); };
  useQuery({
    queryKey: ['cards-start', params.ids ?? ''], enabled: startIds.length > 0,
    queryFn: async () => { const found = await readProductsByIds(await openLocalDb(), startIds); if (!listRef.current.length) update(found); return found; },
  });
  const add = (product: CardProduct) => {
    const result = addProduct(listRef.current, product);
    setError(result.message ?? '');
    update(result.list);
    return !result.message;
  };
  const scan = async (code: string) => {
    const product = await readProductByCode(await openLocalDb(), code);
    if (!product) { setError('Not on this phone. Try Search.'); return false; }
    return add(product);
  };
  const noTemplate = kind === 'PRICING_CARD' ? list.filter((product) => !cardSummary(product.cardStatus).canPrintCard) : [];
  const send = async () => {
    if (saving) return;
    setError('');
    if (noTemplate.length) { setError(`${noTemplate.length} ${noTemplate.length === 1 ? 'product has' : 'products have'} no card template. Remove ${noTemplate.length === 1 ? 'it' : 'them'} or print labels.`); return; }
    let payload;
    try { payload = printRequestPayload({ kind, productIds: list.map((product) => product.id), copies }); } catch (failure) { setError((failure as Error).message); return; }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, payload, randomUUID);
      setQueued((await queuePrintRequest(submission.current.key, payload)).id);
    } catch (failure) { setError((failure as Error).message); } finally { setSaving(false); }
  };
  return (
    <>
      <Stack.Screen options={{ title: 'Print at shop' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          {queued ? <OutboxStatus id={queued} /> : (
            <>
              <ChoiceChips label="Print" options={KINDS} value={kind} onChange={setKind} />
              <ScanPanel onCode={scan} disabled={saving} hint="Scan each product to add it" />
              <PrimaryButton testID="print-add" label="Search products" icon={Search} variant="outline" onPress={() => setPicking(true)} />
            </>
          )}
          {list.length ? (
            <View className="overflow-hidden rounded-2xl border border-border bg-card">
              {list.map((product, index) => {
                const missing = kind === 'PRICING_CARD' && !cardSummary(product.cardStatus).canPrintCard;
                return (
                  <View key={product.id} className={`flex-row items-center gap-2 px-4 py-3 ${index ? 'border-t border-border' : ''}`}>
                    <View className="min-w-0 flex-1">
                      <Text className="font-sans-semibold text-[15px]" style={{ writingDirection: 'auto', textAlign: 'left' }}>{product.name}</Text>
                      <Text className="text-[13px] text-muted-foreground">{missing ? `${productCode(product)} · No card template` : productCode(product)}</Text>
                    </View>
                    {queued ? null : (
                      <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${product.name}`} onPress={() => update(removeProduct(listRef.current, product.id))}
                        className="h-11 w-11 items-center justify-center rounded-full active:bg-muted">
                        <X size={18} color={colors.foreground} />
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </View>
          ) : <Text className="text-center text-sm text-muted-foreground">Nothing chosen yet</Text>}
          {queued ? null : (
            <>
              <QuantityStepper size="compact" min={1} label="Copies of each" value={copies} onChange={(value) => setCopies(Math.min(MAX_COPIES, clampCopies(value)))} />
              {error ? <InlineError message={error} /> : null}
              <Text className="text-xs text-muted-foreground">The request goes to the shop PC. Someone there prints it, and you see the result under My print requests.</Text>
            </>
          )}
        </ScrollView>
        {queued ? null : (
          <DockedBar>
            <PrimaryButton testID="print-send" label={list.length ? `Send ${list.length} to the shop` : 'Add products'} icon={Printer} loading={saving} onPress={() => void send()} />
          </DockedBar>
        )}
      </View>
      <BottomSheet title="Products" visible={picking} onClose={() => setPicking(false)}>
        {picking ? (
          <View style={{ height: Math.round(height * 0.6) }}>
            <ProductPicker onSelect={async (product) => {
              const [local] = await readProductsByIds(await openLocalDb(), [product.id]);
              add(local ?? { id: product.id, name: product.name, sku: product.sku, model: product.model, barcode: product.barcode });
              setPicking(false);
            }} />
          </View>
        ) : null}
      </BottomSheet>
    </>
  );
}
