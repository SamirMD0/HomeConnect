import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { KeyRound, Lock, QrCode, User } from 'lucide-react-native';
import { StatusBanner } from '../components/StatusBanner';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Text } from '../components/ui/text';
import { SLOW_AFTER_MS, SLOW_MESSAGE, signIn, SignInError, type SignInRequest } from '../offline/cloud-sign-in';
import type { CloudPairing } from '../offline/cloud-pairing';
import { useColors } from '../theme/ThemeProvider';
import { AuthLayout } from '../ui/AuthLayout';
import { Pressable } from '../ui/Pressable';

// The browser preview has no constants at all.
const phoneModel = () => (Platform.constants as { Model?: string } | undefined)?.Model?.trim().slice(0, 200) || 'Android phone';

interface Props {
  notice?: string | null;
  onSignedIn: (pairing: CloudPairing) => Promise<void>;
  onPairWithQr: () => void;
}

/** A new phone's first screen: the PC account, or a one-time code to choose its password. */
export function CloudSignInScreen({ notice, onSignedIn, onPairWithQr }: Props) {
  const colors = useColors();
  const [mode, setMode] = useState<'login' | 'activate'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activating = mode === 'activate';

  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [busy]);

  const clearSecrets = () => { setPassword(''); setCode(''); setConfirmation(''); };
  const switchTo = (next: 'login' | 'activate') => { clearSecrets(); setError(null); setMode(next); };
  const ready = Boolean(username.trim() && password && (!activating || (code.trim() && confirmation))) && !busy;

  const submit = async () => {
    Keyboard.dismiss();
    if (!ready) return;
    if (activating && password.length < 8) return setError('The new password needs at least 8 characters.');
    if (activating && password !== confirmation) return setError('The two passwords are not the same.');
    const request: SignInRequest = activating
      ? { kind: 'activate', username: username.trim(), code, newPassword: password }
      : { kind: 'login', username: username.trim(), password };
    setError(null);
    setBusy(true);
    try {
      const pairing = await signIn(request, phoneModel());
      clearSecrets();
      await onSignedIn(pairing);
    } catch (failure) {
      clearSecrets();
      setError(failure instanceof SignInError ? failure.message : 'Could not sign in on this phone. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const secret = { secureTextEntry: true, autoCapitalize: 'none', autoCorrect: false, editable: !busy } as const;
  return (
    <AuthLayout title={activating ? 'Use a code' : 'Sign in'}>
      {notice ? <StatusBanner tone="warning" message={notice} /> : null}
      {error ? <StatusBanner tone="danger" message={error} /> : null}
      {slow ? <StatusBanner message={SLOW_MESSAGE} /> : null}
      <Input label="Username" testID="signin-username" icon={User} value={username} onChangeText={setUsername}
        autoCapitalize="none" autoCorrect={false} autoComplete="username" editable={!busy} />
      {activating ? (
        <Input label="Code" testID="signin-code" icon={KeyRound} value={code} onChangeText={setCode}
          autoCapitalize="characters" autoCorrect={false} editable={!busy} />
      ) : null}
      <Input label={activating ? 'New password' : 'Password'} testID="signin-password" icon={Lock} value={password}
        onChangeText={setPassword} {...secret} onSubmitEditing={activating ? undefined : () => void submit()} />
      {activating ? (
        <Input label="New password again" testID="signin-confirmation" icon={Lock} value={confirmation}
          onChangeText={setConfirmation} {...secret} onSubmitEditing={() => void submit()} />
      ) : null}
      <Button testID="signin-submit" onPress={() => void submit()} loading={busy} disabled={!ready}>
        <Text>{activating ? 'Save password and sign in' : 'Sign in'}</Text>
      </Button>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => switchTo(activating ? 'login' : 'activate')}
        className="min-h-11 items-center justify-center px-2">
        <Text className="text-center font-sans-semibold text-sm text-brand-700">
          {activating ? 'Back to sign in' : 'First time or forgot your password? Use a code'}
        </Text>
      </Pressable>
      <Pressable accessibilityRole="button" disabled={busy} onPress={onPairWithQr}
        className="min-h-11 flex-row items-center justify-center gap-2">
        <QrCode size={16} color={colors['slate-600']} />
        <Text className="text-xs text-slate-600">Pair with QR</Text>
      </Pressable>
    </AuthLayout>
  );
}
