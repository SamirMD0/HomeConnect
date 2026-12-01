import { useEffect, useState, type PropsWithChildren, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Delete, Fingerprint, ScanFace, Store } from 'lucide-react-native';
import { Button } from '../components/ui/button';
import { Text } from '../components/ui/text';
import { StatusBanner } from '../components/StatusBanner';
import { cn } from '../lib/utils';
import { useColors } from '../theme/ThemeProvider';
import { useLockState, useSecurity } from './SecurityProvider';
import { hasBiometrics } from './biometrics';
import { openLocalDb } from '../offline/expo-db';

const MAX = 6;
const MIN = 4;

/** Full-screen lock layout: logo, title, then the content. */
export function LockLayout({ title, children }: PropsWithChildren<{ title: string }>) {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="flex-1 items-center bg-background px-6"
      style={{ paddingTop: insets.top + 40, paddingBottom: insets.bottom + 20 }}
    >
      <View className="items-center gap-4">
        <View className="h-14 w-14 items-center justify-center rounded-2xl bg-primary">
          <Store size={28} color="#ffffff" />
        </View>
        <Text accessibilityRole="header" className="font-sans-bold text-xl">
          {title}
        </Text>
      </View>
      <View className="w-full max-w-sm flex-1 items-center justify-end gap-6">{children}</View>
    </View>
  );
}

function Dots({ length, error }: { length: number; error: boolean }) {
  return (
    <View accessible accessibilityLabel={`${length} digits entered`} className="flex-row gap-3.5">
      {Array.from({ length: MAX }, (_, index) => (
        <View
          key={index}
          className={cn(
            'h-3.5 w-3.5 rounded-full',
            index < length ? (error ? 'bg-danger' : 'bg-primary') : 'border-2 border-slate-300'
          )}
        />
      ))}
    </View>
  );
}

function Key({ label, onPress, children, disabled }: { label: string; onPress?: () => void; children: ReactNode; disabled?: boolean }) {
  if (!onPress) return <View className="h-[72px] w-[72px]" />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      className={cn('h-[72px] w-[72px] items-center justify-center rounded-full bg-card active:bg-muted', disabled && 'opacity-40')}
    >
      {children}
    </Pressable>
  );
}

/** Number keypad; `extra` sits bottom-left (fingerprint), backspace bottom-right. */
function Keypad({ onDigit, onDelete, extra, disabled }: { onDigit: (d: string) => void; onDelete: () => void; extra?: ReactNode; disabled?: boolean }) {
  const colors = useColors();
  const rows = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9']];
  return (
    <View className="gap-4">
      {rows.map((row) => (
        <View key={row[0]} className="flex-row gap-6">
          {row.map((digit) => (
            <Key key={digit} label={digit} disabled={disabled} onPress={() => onDigit(digit)}>
              <Text className="font-sans-semibold text-[28px]">{digit}</Text>
            </Key>
          ))}
        </View>
      ))}
      <View className="flex-row gap-6">
        {extra ?? <Key label="">{null}</Key>}
        <Key label="0" disabled={disabled} onPress={() => onDigit('0')}>
          <Text className="font-sans-semibold text-[28px]">0</Text>
        </Key>
        <Key label="Delete" disabled={disabled} onPress={onDelete}>
          <Delete size={26} color={colors.foreground} />
        </Key>
      </View>
    </View>
  );
}

/** Unlock with the PIN pad, or create a PIN in two steps (enter, confirm). */
export function PinForm({ setup = false }: { setup?: boolean }) {
  const security = useSecurity(),
    lock = useLockState(),
    colors = useColors();
  const [pin, setPin] = useState(''),
    [first, setFirst] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const wait = Math.max(0, Math.ceil(((lock.record?.lockedUntil ?? 0) - now) / 1000));
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await work();
      if (result === false) setError('Wrong PIN');
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setPin('');
      setBusy(false);
    }
  };
  const confirming = setup && first !== null;
  const ready = pin.length >= MIN && !wait && !busy;
  const submit = () => {
    if (!ready) return;
    if (setup && first === null) {
      setFirst(pin);
      setPin('');
      setError('');
      return;
    }
    if (setup) {
      const chosen = first!;
      setFirst(null);
      void run(() => security.setup(chosen, pin));
      return;
    }
    void run(() => security.controller!.unlockPin(pin));
  };
  const biometric = !setup && lock.record?.biometric;
  const unlockBiometric = () =>
    void run(async () => {
      const result = await security.controller!.unlockBiometric();
      if (!result) setError('Use your PIN');
      return true;
    });
  const forgot = () =>
    void run(async () => {
      const db = await openLocalDb();
      const [{ count } = { count: 0 }] = await db.query<{ count: number }>(
        "SELECT count(*) AS count FROM outbox WHERE archived=0 AND local_status IN ('queued','sent','awaiting_photo','pending','claimed')"
      );
      Alert.alert(
        'Pair this phone again?',
        `${count} unfinished action${count === 1 ? '' : 's'} on this phone. Unsent actions and photos cannot be sent after this reset. Their summaries will be kept. Check the shop PC before entering them again.`,
        [
          { text: 'Keep phone', style: 'cancel' },
          {
            text: 'Reset and pair again',
            style: 'destructive',
            onPress: () => void security.controller!.forget().catch((failure) => setError(failure.message)),
          },
        ]
      );
    });
  const title = setup ? (confirming ? 'Confirm your PIN' : 'Create a PIN') : 'Enter your PIN';
  return (
    <LockLayout title={title}>
      <View className="items-center gap-3">
        <Dots length={pin.length} error={Boolean(error)} />
        <Text accessibilityLiveRegion="polite" className={cn('h-5 text-sm', error ? 'text-danger' : 'text-muted-foreground')}>
          {wait ? `Try again in ${wait}s` : error || (setup ? `${MIN}–${MAX} digits` : '')}
        </Text>
      </View>
      <Keypad
        disabled={busy || Boolean(wait)}
        onDigit={(digit) => {
          setError('');
          setPin((value) => (value.length < MAX ? value + digit : value));
        }}
        onDelete={() => setPin((value) => value.slice(0, -1))}
        extra={
          biometric ? (
            <Key label="Unlock with fingerprint or face" disabled={busy} onPress={unlockBiometric}>
              <Fingerprint size={30} color={colors.primary} />
            </Key>
          ) : undefined
        }
      />
      <View className="w-full gap-2">
        <Button size="lg" disabled={!ready} loading={busy} onPress={submit}>
          <Text>{setup ? (confirming ? 'Save PIN' : 'Continue') : 'Unlock'}</Text>
        </Button>
        {!setup ? (
          <Button variant="ghost" disabled={busy} onPress={forgot}>
            <Text className="text-muted-foreground">Forgot PIN</Text>
          </Button>
        ) : confirming ? (
          <Button variant="ghost" disabled={busy} onPress={() => { setFirst(null); setPin(''); }}>
            <Text className="text-muted-foreground">Start again</Text>
          </Button>
        ) : null}
      </View>
    </LockLayout>
  );
}

/** After a new PIN: offer fingerprint/face unlock. */
export function BiometricOffer() {
  const security = useSecurity(),
    colors = useColors();
  const [available, setAvailable] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    void hasBiometrics()
      .then(setAvailable)
      .catch(() => {});
  }, []);
  return (
    <LockLayout title={available ? 'Faster unlock' : 'PIN saved'}>
      {available ? (
        <View className="items-center gap-5">
          <View className="h-28 w-28 items-center justify-center rounded-full bg-accent">
            <View className="h-20 w-20 items-center justify-center rounded-full bg-card">
              <Fingerprint size={44} color={colors.primary} />
            </View>
          </View>
          <View className="flex-row items-center gap-2">
            <ScanFace size={18} color={colors['muted-foreground']} />
            <Text className="text-sm text-muted-foreground">Fingerprint or face</Text>
          </View>
        </View>
      ) : null}
      {error ? <StatusBanner tone="warning" message={error} /> : null}
      <View className="w-full gap-2">
        {available ? (
          <Button
            size="lg"
            loading={busy}
            onPress={() => {
              setBusy(true);
              void security
                .controller!.preferences({ biometric: true })
                .then((success) => {
                  if (success) security.finishOffer();
                  else setError('Use your PIN, or try fingerprint again.');
                })
                .catch((failure) => setError(failure.message))
                .finally(() => setBusy(false));
            }}
          >
            <Text>Turn on</Text>
          </Button>
        ) : null}
        <Button size="lg" variant={available ? 'ghost' : 'default'} disabled={busy} onPress={security.finishOffer}>
          <Text className={available ? 'text-muted-foreground' : undefined}>{available ? 'Not now' : 'Continue'}</Text>
        </Button>
      </View>
    </LockLayout>
  );
}

/** Locked while secure storage loads or after an error. */
export function LockMessage({ error, onReset }: { error?: string | null; onReset?: () => void }) {
  return (
    <LockLayout title="Home Connect locked">
      {error ? <StatusBanner tone="warning" message={error} /> : <ActivityIndicator accessibilityLabel="Preparing secure phone storage" />}
      {onReset ? (
        <Button size="lg" className="w-full" onPress={onReset}>
          <Text>Pair again</Text>
        </Button>
      ) : null}
    </LockLayout>
  );
}
