import { useEffect, type PropsWithChildren } from 'react';
import { Alert, View } from 'react-native';
import { useSession } from '../session/SessionProvider';
import { useLockState, useSecurity } from './SecurityProvider';
import { BiometricOffer, LockMessage, PinForm } from './LockScreen';

export function ProtectedContent({
  allowed,
  children,
  fallback,
}: {
  allowed: boolean;
  fallback: React.ReactNode;
  children: React.ReactNode;
}) {
  return <>{allowed ? children : fallback}</>;
}

export function SecurityGate({ children }: PropsWithChildren) {
  const session = useSession(),
    security = useSecurity(),
    state = useLockState();
  useEffect(() => {
    if (session.mode === 'cloud' && ['loading', 'setup', 'locked', 'wiping', 'error'].includes(state.phase))
      void import('./capture-cache')
        .then((cache) => cache.clearCloudCaptureCache())
        .catch(() => {});
  }, [session.mode, state.phase]);
  if (session.mode !== 'cloud') return <>{children}</>;
  const fallback = state.hidden ? (
    // Recents thumbnail: a plain themed page, no shop data.
    <View className="flex-1 bg-background" accessibilityLabel="Home Connect locked" />
  ) : !security.ready || state.phase === 'loading' || state.phase === 'wiping' ? (
    <LockMessage error={security.error} />
  ) : state.phase === 'setup' ? (
    <PinForm setup />
  ) : state.phase === 'error' ? (
    <LockMessage
      error={state.error ?? 'Could not read security settings.'}
      onReset={() =>
        Alert.alert('Sign in again?', 'Saved action summaries will be kept. Check the PC before entering actions again.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Reset phone', style: 'destructive', onPress: () => void security.controller!.forget() },
        ])
      }
    />
  ) : security.offering ? (
    <BiometricOffer />
  ) : (
    <PinForm />
  );
  // Preserve a short camera/picker round trip only with native preview protection.
  // Once locked, the data tree is always unmounted, including all portal content.
  const allowed =
    security.ready && state.phase === 'unlocked' && !security.offering && (!state.hidden || security.previewProtected);
  return (
    <ProtectedContent allowed={allowed} fallback={fallback}>
      <View style={{ flex: 1, display: state.hidden ? 'none' : 'flex' }}>{children}</View>
    </ProtectedContent>
  );
}
