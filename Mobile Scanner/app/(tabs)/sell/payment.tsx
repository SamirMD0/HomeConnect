import { useSession } from '../../../src/session/SessionProvider';
import { CustomersScreen } from '../../../src/lookup/screens/CustomersScreen';
import { Stack, useRouter } from 'expo-router';
import { EmptyState } from '../../../src/components/EmptyState';
import { unavailableMessage } from '../../../src/navigation/feature-availability';
export default function Upcoming() {
  const router = useRouter();
  const session = useSession();
  if (session.mode === 'cloud')
    return (
      <>
        <Stack.Screen options={{ title: 'Choose customer to pay' }} />
        <CustomersScreen
          onSelect={(id) => router.push({ pathname: '/(tabs)/sell/collect/[id]', params: { id } })}
        />
      </>
    );
  // Not reachable from any entry on the shop Wi-Fi (feature-availability: customerPayment).
  return (
    <>
      <Stack.Screen options={{ title: 'Take payment' }} />
      <EmptyState title="Take payment" message={unavailableMessage('customerPayment', session.mode)} />
    </>
  );
}
