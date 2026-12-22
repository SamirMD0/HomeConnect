import { useRef, useState } from 'react';
import { productCode } from '../lib/product-code';
import { Stack } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Check, Printer } from 'lucide-react-native';
import { Text } from '../components/ui/text';
import { Pressable } from '../ui/Pressable';
import { useColors } from '../theme/ThemeProvider';
import { OutboxStatus } from '../offline/OutboxStatus';
import { DockedBar, InlineError, PrimaryButton, SectionHeader } from '../kit';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { QuantityStepper } from '../stock/QuantityStepper';
import { NeedsCloud } from '../transfers/TransferParts';
import { queuePrintRequest } from './card-actions';
import { MAX_COPIES, MAX_PRINT_PRODUCTS, clampCopies, printRequestPayload, toggleAll, toggleOne } from './card-model';
import { useCards } from './useCards';

/** Products whose price changed since their card was printed: pick some, or all, and send one request. */
export function NeedsCardScreen() {
  return (
    <NeedsCloud title="Needs new card">
      <Needs />
    </NeedsCloud>
  );
}

function Needs() {
  const colors = useColors();
  const cards = useCards();
  const list = cards.data?.needs ?? [];
  const [chosen, setChosen] = useState<string[]>([]);
  const [copies, setCopies] = useState(1);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string | null>(null);
  const submission = useRef<Submission | null>(null);
  const ids = list.map((product) => product.id);
  // A product that no longer needs a card drops out of the choice.
  const picked = chosen.filter((id) => ids.includes(id));
  const send = async () => {
    if (saving) return;
    setError('');
    let payload;
    try { payload = printRequestPayload({ kind: 'PRICING_CARD', productIds: picked, copies }); } catch (failure) { setError((failure as Error).message); return; }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, payload, randomUUID);
      setQueued((await queuePrintRequest(submission.current.key, payload)).id);
    } catch (failure) { setError((failure as Error).message); } finally { setSaving(false); }
  };
  return (
    <>
      <Stack.Screen options={{ title: 'Needs new card' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          {queued ? <OutboxStatus id={queued} /> : null}
          <Text className="text-[13px] text-muted-foreground">The price changed after the last card was printed for these products.</Text>
          {list.length ? (
            <>
              <View className="flex-row items-center justify-between">
                <SectionHeader title={`${list.length} ${list.length === 1 ? 'product' : 'products'}`} />
                <Pressable accessibilityRole="button" testID="needs-select-all" onPress={() => setChosen(toggleAll(ids, picked))} className="min-h-11 justify-center px-2">
                  <Text className="font-sans-semibold text-sm text-primary">{ids.slice(0, MAX_PRINT_PRODUCTS).every((id) => picked.includes(id)) ? 'Clear' : 'Select all'}</Text>
                </Pressable>
              </View>
              <View className="overflow-hidden rounded-2xl border border-border bg-card">
                {list.map((product, index) => {
                  const on = picked.includes(product.id);
                  return (
                    <Pressable key={product.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={product.name}
                      testID={`needs-${product.id}`} onPress={() => setChosen(toggleOne(picked, product.id))}
                      className={`flex-row items-center gap-3 px-4 py-3 active:bg-muted ${index ? 'border-t border-border' : ''}`}>
                      <View className={`h-6 w-6 items-center justify-center rounded-md border ${on ? 'border-primary bg-primary' : 'border-border'}`}>
                        {on ? <Check size={16} color={colors.primaryForeground} /> : null}
                      </View>
                      <View className="min-w-0 flex-1">
                        <Text className="font-sans-semibold text-[15px]" style={{ writingDirection: 'auto', textAlign: 'left' }}>{product.name}</Text>
                        <Text className="text-[13px] text-muted-foreground">
                          {[productCode(product), product.cardStatus?.lastPrintedPrice && product.cardStatus.currentPrice ? `${product.cardStatus.lastPrintedPrice} → ${product.cardStatus.currentPrice}` : null].filter(Boolean).join(' · ')}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              {list.length > MAX_PRINT_PRODUCTS ? <Text className="text-xs text-muted-foreground">One request holds up to {MAX_PRINT_PRODUCTS} products. Send it, then select the rest.</Text> : null}
              {queued ? null : <QuantityStepper size="compact" min={1} label="Copies of each card" value={copies} onChange={(value) => setCopies(Math.min(MAX_COPIES, clampCopies(value)))} />}
              {error ? <InlineError message={error} /> : null}
            </>
          ) : (
            <View className="py-6"><Text className="text-center text-sm text-muted-foreground">{cards.data ? 'Every printed card is up to date' : 'Not synced yet'}</Text></View>
          )}
        </ScrollView>
        {list.length && !queued ? (
          <DockedBar>
            <PrimaryButton testID="needs-send" label={picked.length ? `Send ${picked.length} to the shop` : 'Choose products'} icon={Printer} loading={saving} onPress={() => void send()} />
          </DockedBar>
        ) : null}
      </View>
    </>
  );
}
