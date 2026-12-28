import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Check, Save } from 'lucide-react-native';
import { formatMoney } from '@shared/money-format';
import type { ProductRead } from '@shared/lookup-contracts';
import { getProduct } from '../api/catalog-api';
import { queryKeys } from '../query/keys';
import { useLookup } from '../lookup/useLookup';
import { AppInput } from '../components/AppInput';
import { EmptyState } from '../components/EmptyState';
import { Text } from '../components/ui/text';
import { OutboxStatus } from '../offline/OutboxStatus';
import { useSession } from '../session/SessionProvider';
import { InlineError, PrimaryButton, SectionHeader } from '../kit';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { NeedsCloud } from '../transfers/TransferParts';
import { PhotoButton, ProductFields } from './ProductFields';
import { queuePricing, queueProductPhoto, queueProductUpdate } from './product-actions';
import { editForm, pricingPayload, updateProductPayload, type EditableProduct } from './product-model';

type Section = 'details' | 'price' | 'photo';

/** Admin only: the product's details and selling price, and its cost price. The PC applies its own rules. */
export function EditProductScreen() {
  return (
    <NeedsCloud title="Edit product">
      <Loader />
    </NeedsCloud>
  );
}

function Loader() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const { client, scope } = useLookup();
  const session = useSession();
  const product = useQuery({ queryKey: queryKeys.product(scope, id), queryFn: () => getProduct(client, id), enabled: Boolean(id) });
  if (session.cloudPairing?.role !== 'ADMIN') return <EmptyState title="Edit product" message="Only an admin can edit products." />;
  if (product.isError) return <InlineError message={product.error?.message ?? 'Product not loaded'} onRetry={() => void product.refetch()} />;
  if (!product.data) return <Text className="p-4 text-sm text-muted-foreground">Loading</Text>;
  return <Edit product={product.data} />;
}

function Edit({ product }: { product: ProductRead }) {
  // The form starts from the product as opened; a later sync does not move it under the user's hands.
  const [original] = useState(() => product as unknown as EditableProduct);
  const [form, setForm] = useState(() => editForm(original));
  const [cost, setCost] = useState(''),
    [reason, setReason] = useState('');
  const [error, setError] = useState<{ at: Section; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[]>([]);
  const submission = useRef<Submission | null>(null);
  const currency = product.priceCurrency ?? 'USD';
  // The synced record carries the average cost (admins only), not the cost price itself.
  const averageCost = (product as ProductRead & { averageCostUsd?: string | null }).averageCostUsd;

  const queue = async (at: Section, build: () => unknown, run: (key: string, value: any) => Promise<{ id: string }>) => {
    if (saving) return;
    setError(null);
    let value: unknown;
    try {
      value = build();
    } catch (failure) {
      setError({ at, message: (failure as Error).message });
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, value, randomUUID);
      const row = await run(submission.current.key, value);
      setQueued((current) => [...current, row.id]);
    } catch (failure) {
      setError({ at, message: (failure as Error).message });
    } finally {
      setSaving(false);
    }
  };
  const saveDetails = () => void queue('details', () => updateProductPayload(original, form), (key, payload) => queueProductUpdate(key, payload, original.name));
  const savePrice = () => void queue('price', () => pricingPayload(original.id, cost, reason), (key, payload) => queuePricing(key, payload, original.name));
  const savePhoto = (uri: string) => void queue('photo', () => ({ photo: uri }), (key) => queueProductPhoto(key, original.id, original.name, uri));
  const errorAt = (at: Section) => (error?.at === at ? <InlineError message={error.message} /> : null);

  return (
    <>
      <Stack.Screen options={{ title: 'Edit product' }} />
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-28 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
        {queued.map((row) => (
          <OutboxStatus key={row} id={row} />
        ))}
        <SectionHeader title="Details" />
        <ProductFields form={form} onChange={setForm} />
        <AppInput label="Discount" testID="product-discount" keyboardType="decimal-pad" value={form.discount} onChangeText={(discount) => setForm((current) => ({ ...current, discount }))} />
        <AppInput label="Notes" multiline value={form.notes} onChangeText={(notes) => setForm((current) => ({ ...current, notes }))} />
        {errorAt('details')}
        <PrimaryButton testID="product-update" label="Save details" icon={Save} loading={saving} onPress={saveDetails} />
        <PhotoButton label="New photo" onPhoto={savePhoto} onError={(message) => setError(message ? { at: 'photo', message } : null)} />
        {errorAt('photo')}

        <SectionHeader title="Price" />
        <View className="gap-3">
          {averageCost ? <Text className="text-sm text-muted-foreground">{`Average cost ${formatMoney(Number(averageCost).toFixed(2), 'USD')}`}</Text> : null}
          <AppInput label={`Cost price (${currency})`} testID="product-cost" keyboardType="decimal-pad" value={cost} onChangeText={setCost} />
          <AppInput label="Note (optional)" testID="product-cost-reason" value={reason} onChangeText={setReason} />
          {errorAt('price')}
          <PrimaryButton testID="product-pricing" label="Save cost price" icon={Check} variant="outline" loading={saving} onPress={savePrice} />
        </View>
      </ScrollView>
    </>
  );
}
