import { useRef, useState } from 'react';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Image, ScrollView, View } from 'react-native';
import { Check, PackagePlus } from 'lucide-react-native';
import { OutboxStatus } from '../offline/OutboxStatus';
import { useSession } from '../session/SessionProvider';
import { DockedBar, InlineError, PrimaryButton } from '../kit';
import { ChoiceChips } from '../funds/FundsParts';
import { PartialQueueError } from '../funds/funds-actions';
import { nextSubmission, type Submission } from '../funds/funds-model';
import { NeedsCloud } from '../transfers/TransferParts';
import { PhotoButton, ProductFields } from './ProductFields';
import { queueNewProduct } from './product-actions';
import { createProductPayload, emptyProductForm } from './product-model';
import { ASK_ADMIN } from './product-access';
import { useCanAddProducts } from './useCanAddProducts';
import { EmptyState } from '../components/EmptyState';

/** Add a product, usually from a barcode the shop does not know yet. The PC creates it. */
export function NewProductScreen() {
  return (
    <NeedsCloud title="Add product">
      <NewProduct />
    </NeedsCloud>
  );
}

function NewProduct() {
  const router = useRouter(),
    session = useSession();
  const { barcode = '' } = useLocalSearchParams<{ barcode?: string }>();
  const role = session.cloudPairing?.role ?? 'EMPLOYEE';
  const adding = useCanAddProducts();
  const [form, setForm] = useState(() => emptyProductForm(barcode));
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [queued, setQueued] = useState<string[] | null>(null);
  const submission = useRef<Submission | null>(null);

  const save = async () => {
    if (saving) return;
    setError('');
    let payload;
    try {
      payload = createProductPayload(form, role);
    } catch (failure) {
      setError((failure as Error).message);
      return;
    }
    setSaving(true);
    try {
      const { randomUUID } = await import('expo-crypto');
      submission.current = nextSubmission(submission.current, { payload, photo }, randomUUID);
      const rows = await queueNewProduct(submission.current.key, payload, photo);
      setQueued(rows.map((row) => row.id));
    } catch (failure) {
      if (failure instanceof PartialQueueError) setQueued(failure.rows.map((row) => row.id));
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (adding.loading) return <Stack.Screen options={{ title: 'Add product' }} />;
  if (!adding.canAdd)
    return (
      <>
        <Stack.Screen options={{ title: 'Add product' }} />
        <EmptyState title="Add product" message={ASK_ADMIN} />
      </>
    );

  if (queued)
    return (
      <>
        <Stack.Screen options={{ title: 'Add product' }} />
        <View className="flex-1 bg-background">
          <ScrollView contentContainerClassName="gap-3 px-4 pt-4">
            {error ? <InlineError message={error} /> : null}
            {queued.map((row) => (
              <OutboxStatus key={row} id={row} />
            ))}
          </ScrollView>
          <DockedBar>
            <PrimaryButton label="Done" icon={Check} onPress={() => router.back()} />
          </DockedBar>
        </View>
      </>
    );

  return (
    <>
      <Stack.Screen options={{ title: 'Add product' }} />
      <View className="flex-1 bg-background">
        <ScrollView className="flex-1" keyboardShouldPersistTaps="handled" contentContainerClassName="gap-4 px-4 pb-8 pt-4" contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>
          <ProductFields form={form} onChange={setForm} />
          {role === 'ADMIN' ? (
            <ChoiceChips<'yes' | 'no'> label="Count stock" options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]}
              value={form.trackStock ? 'yes' : 'no'} onChange={(value) => setForm((current) => ({ ...current, trackStock: value === 'yes' }))} />
          ) : null}
          {photo ? <Image source={{ uri: photo }} style={{ width: 120, height: 120, borderRadius: 12 }} accessibilityLabel="Product photo" /> : null}
          <PhotoButton label={photo ? 'Take it again' : 'Photo'} onPhoto={setPhoto} onError={setError} />
          {error ? <InlineError message={error} /> : null}
        </ScrollView>
        <DockedBar>
          <PrimaryButton testID="product-save" label="Save product" icon={PackagePlus} loading={saving} onPress={() => void save()} />
        </DockedBar>
      </View>
    </>
  );
}
