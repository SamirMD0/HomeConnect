import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native';
import { SupplierBills } from '../../suppliers/SupplierTabs';

/** `suppliers/detail/[id]/bills`: the profile's Bills tab as its own screen. */
export function BillsScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: 'Bills' }} />
      <ScrollView
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 px-4 pb-10 pt-4"
        contentContainerStyle={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}
      >
        <SupplierBills supplierId={id} />
      </ScrollView>
    </>
  );
}
