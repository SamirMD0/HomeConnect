import { useEffect, useState } from 'react';
import { BackHandler } from 'react-native';
import { theme } from '../../src/theme';
import { CloudSignInScreen } from '../../src/screens/CloudSignInScreen';
import { ConnectionSetupScreen } from '../../src/screens/ConnectionSetupScreen';
import { useSession } from '../../src/session/SessionProvider';
import { SafeAreaView } from 'react-native-safe-area-context';
export default function Connection() {
  const session = useSession();
  const [pairing, setPairing] = useState(false);
  useEffect(() => {
    if (!pairing) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { setPairing(false); return true; });
    return () => back.remove();
  }, [pairing]);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }}>
      {pairing
        ? <ConnectionSetupScreen initialSettings={session.connection} onConnected={session.connect} onCloudPaired={session.connectCloud} notice={session.connectionNotice} />
        : <CloudSignInScreen notice={session.connectionNotice} onSignedIn={session.connectCloud} onPairWithQr={() => setPairing(true)} />}
    </SafeAreaView>
  );
}
