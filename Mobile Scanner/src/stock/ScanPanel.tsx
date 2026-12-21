import { useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { CameraView, useCameraPermissions, type BarcodeType } from 'expo-camera';
import { Camera, CameraOff, CornerDownLeft } from 'lucide-react-native';
import { Pressable } from '../ui/Pressable';
import { Text, FONT_SCALE_CAP } from '../components/ui/text';
import { useColors } from '../theme/ThemeProvider';
import { cn } from '../lib/utils';
import { recentSubmission, shouldSuppressDuplicate, type RecentSubmission } from '../utils/duplicate-scan';
import { prepareScanCode } from '../utils/scan-code';

const PRODUCT_BARCODE_TYPES: BarcodeType[] = ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'codabar'];

/**
 * Continuous scanner for counting, receiving and price checks: a camera with
 * a scan frame, and a typed / pasted code field for damaged labels or no
 * camera. The same code is ignored for 2.5 s so one barcode held in front of
 * the lens counts once. When `onCode` resolves true the frame flashes green
 * (a visual tick until haptics arrive with the APK).
 */
export function ScanPanel({
  onCode,
  disabled = false,
  hint,
  autoOpen = false,
  height,
  compact = false,
}: {
  /** Return true when the code was found and used (flashes the frame). */
  onCode: (code: string) => Promise<boolean | void>;
  disabled?: boolean;
  hint?: string;
  /** Open the camera straight away (price check). */
  autoOpen?: boolean;
  height?: number;
  /** Typed code first and a small camera button; the camera frame opens only on tap (count, receive). */
  compact?: boolean;
}) {
  const colors = useColors();
  const { height: screen } = useWindowDimensions();
  const [permission, requestPermission] = useCameraPermissions();
  const [cameraOn, setCameraOn] = useState(false),
    [busy, setBusy] = useState(false),
    [manual, setManual] = useState(''),
    [message, setMessage] = useState('');
  const recent = useRef<RecentSubmission | null>(null),
    inFlight = useRef(false);
  const flash = useSharedValue(0);
  const flashStyle = useAnimatedStyle(() => ({ opacity: flash.value }));

  const submit = async (raw: string) => {
    const prepared = prepareScanCode(raw);
    if (!prepared.ok) {
      setMessage(prepared.message);
      return;
    }
    const now = Date.now();
    if (inFlight.current || shouldSuppressDuplicate(recent.current, prepared.code, now)) return;
    recent.current = recentSubmission(prepared.code, now);
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try {
      const found = await onCode(prepared.code);
      if (found) flash.value = withSequence(withTiming(0.85, { duration: 90 }), withTiming(0, { duration: 420 }));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const openCamera = async () => {
    const granted = permission?.granted || (await requestPermission()).granted;
    if (!granted) {
      setMessage('No camera access. Type the code.');
      return;
    }
    setCameraOn(true);
  };
  useEffect(() => {
    if (autoOpen) void openCamera();
    // Only on first mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sendManual = () => {
    const code = manual;
    setManual('');
    recent.current = null;
    void submit(code);
  };
  const frameHeight = height ?? Math.round(Math.min(320, screen * 0.36));

  return (
    <View className="gap-3">
      {compact && !cameraOn ? null : (
      <View
        collapsable={false}
        className="overflow-hidden rounded-3xl bg-slate-900"
        style={{ height: cameraOn ? frameHeight : 96 }}
      >
        {cameraOn ? (
          <>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: PRODUCT_BARCODE_TYPES }}
              onBarcodeScanned={disabled ? undefined : ({ data }) => void submit(data)}
              onMountError={({ message: error }) => {
                setCameraOn(false);
                setMessage(`Camera could not start: ${error}`);
              }}
            />
            {/* Scan frame: where to hold the barcode. */}
            <View pointerEvents="none" className="absolute inset-x-10 top-1/4 h-1/2 rounded-2xl border-2 border-white/80" />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close camera"
              onPress={() => setCameraOn(false)}
              style={{ position: 'absolute', top: 10, right: 10 }}
              className="h-11 w-11 items-center justify-center rounded-full bg-black/50"
            >
              <CameraOff size={20} color="#fff" />
            </Pressable>
          </>
        ) : (
          <Pressable
            testID="open-camera"
            accessibilityRole="button"
            accessibilityLabel="Open camera"
            onPress={() => void openCamera()}
            className="flex-1 flex-row items-center justify-center gap-3 active:opacity-80"
          >
            <Camera size={26} color="#fff" />
            <Text className="font-sans-bold text-base text-white">Open camera</Text>
          </Pressable>
        )}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors['emerald-500'] }, flashStyle]} />
        {busy ? (
          <View pointerEvents="none" className="absolute bottom-3 self-center rounded-full bg-black/60 px-3 py-1">
            <Text className="text-xs text-white">Looking up…</Text>
          </View>
        ) : null}
      </View>
      )}
      <View className="flex-row items-center gap-2">
        <View className="h-14 min-w-0 flex-1 flex-row items-center rounded-2xl bg-muted px-4">
          <TextInput
            maxFontSizeMultiplier={FONT_SCALE_CAP}
            testID="scan-code-input"
            accessibilityLabel="Barcode or SKU"
            placeholder="Type or paste a code"
            placeholderTextColor={colors['slate-400']}
            value={manual}
            onChangeText={setManual}
            autoCapitalize="characters"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={sendManual}
            editable={!disabled}
            className="h-14 flex-1 font-sans text-base text-foreground"
          />
        </View>
        <Pressable
          testID="scan-code-submit"
          accessibilityRole="button"
          accessibilityLabel="Look up code"
          disabled={disabled || busy || !manual.trim()}
          onPress={sendManual}
          className={cn('h-14 w-14 items-center justify-center rounded-2xl bg-primary active:bg-brand-700', (disabled || busy || !manual.trim()) && 'opacity-40')}
        >
          <CornerDownLeft size={22} color={colors['primary-foreground']} />
        </Pressable>
        {compact && !cameraOn ? (
          <Pressable
            testID="open-camera"
            accessibilityRole="button"
            accessibilityLabel="Open camera"
            onPress={() => void openCamera()}
            className="h-14 w-14 items-center justify-center rounded-2xl border border-border bg-card active:bg-muted"
          >
            <Camera size={22} color={colors.foreground} />
          </Pressable>
        ) : null}
      </View>
      {message ? <Text className="text-sm text-red-700">{message}</Text> : hint ? <Text className="text-[13px] text-muted-foreground">{hint}</Text> : null}
    </View>
  );
}
