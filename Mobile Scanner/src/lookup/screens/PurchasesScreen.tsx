import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native';
import { SupplierPurchases } from '../../suppliers/SupplierTabs';

/** `suppliers/detail/[id]/purchases`: the profile's Purchases tab as its own screen. */
export function PurchasesScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: 'Purchases' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-10 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
      >
        <SupplierPurchases supplierId={id} />
      </ScrollView>
    </>
  );
}
