import { useLocalSearchParams, useRouter } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { ScannerScreen } from '../src/screens/ScannerScreen';
import { useSession } from '../src/session/SessionProvider';
import { handBack, isScanPurpose } from '../src/repairs/scan-handoff';
import { ASK_ADMIN } from '../src/products/product-access';
import { useCanAddProducts } from '../src/products/useCanAddProducts';
export default function Scan() {
  const session = useSession(),
    router = useRouter();
  const { purpose } = useLocalSearchParams<{ purpose?: string }>();
  const adding = useCanAddProducts();
  if (!session.connection || !session.token) return null;
  return (
    <ScannerScreen
      connection={session.connection}
      token={session.token}
      userDisplayName={session.user?.fullName ?? ''}
      startupMessage={null}
      onSessionInvalid={() => session.invalidateToken(session.token!)}
      onDone={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
      onProductDetail={(id) =>
        router.replace({ pathname: '/(tabs)/stock/product/[id]', params: { id } })
      }
      onUseProduct={
        isScanPurpose(purpose)
          ? {
              label: purpose === 'repair' ? 'Use for this repair' : purpose === 'transfer' ? 'Add to transfer' : purpose === 'move' ? 'Move this product' : 'Check this product',
              use: (product) => {
                handBack(purpose, { id: product.id, name: product.name, model: product.model || null, brand: product.brand, barcode: product.barcode });
                router.back();
              },
            }
          : undefined
      }
      onAddProduct={
        adding.canAdd && !isScanPurpose(purpose)
          ? (barcode) => router.replace({ pathname: '/(tabs)/stock/product-new', params: { barcode } })
          : undefined
      }
      notFoundNote={session.mode === 'cloud' && !adding.canAdd && !adding.loading && !isScanPurpose(purpose) ? ASK_ADMIN : undefined}
      onAddToOrder={
        session.mode !== 'cloud' && session.can('orders.create')
          ? (id) =>
              router.replace({
                pathname: '/(tabs)/sell/new-order',
                params: { productId: id, scanKey: randomUUID() },
              })
          : undefined
      }
    />
  );
}
