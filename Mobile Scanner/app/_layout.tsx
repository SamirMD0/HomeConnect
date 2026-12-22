import '../global.css';
import { FONT_SCALE_CAP } from '../src/components/ui/text';
import { Stack } from 'expo-router';
import { PortalHost } from '@rn-primitives/portal';
import { useFonts } from 'expo-font';
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
  PlusJakartaSans_800ExtraBold,
} from '@expo-google-fonts/plus-jakarta-sans';
import { NotoSansArabic_400Regular } from '@expo-google-fonts/noto-sans-arabic';
import { GlassBackdrop } from '../src/components/ui/glass';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { StatusBar } from 'expo-status-bar';
import { ThemeProvider, useTheme } from '../src/theme/ThemeProvider';
import { DarkTheme, DefaultTheme, ThemeProvider as NavigationThemeProvider } from '@react-navigation/native';
import { SessionProvider, useSession } from '../src/session/SessionProvider';
import { QueryProvider } from '../src/query/QueryProvider';
import { ErrorState } from '../src/components/ErrorState';
import { AppButton } from '../src/components/AppButton';
import { theme } from '../src/theme';
import { BranchHeader } from '../src/navigation/BranchHeader';
import { UpdateBanner } from '../src/updates/UpdateBanner';
import { UpdateAlerts } from '../src/updates/UpdateAlerts';
import { ConnectionLogPanel } from '../src/connection/ConnectionLogPanel';
import { useState } from 'react';
import { CloudSyncRuntime } from '../src/offline/CloudSyncRuntime';
import {SecurityProvider} from '../src/security/SecurityProvider';
import {SecurityGate} from '../src/security/SecurityGate';
function Navigation() {
  const session = useSession();
  const appTheme = useTheme();
  const [detailsOpen, setDetailsOpen] = useState(false);
  if (session.phase === 'restoring')
    return (
      <SafeAreaView
        style={{
          flex: 1,
          justifyContent: 'center',
          gap: 16,
          backgroundColor: theme.colors.background,
        }}
      >
        <ActivityIndicator color={theme.colors.brand} />
        <Text maxFontSizeMultiplier={FONT_SCALE_CAP} style={{ textAlign: 'center', color: theme.colors.muted }}>
          Connecting to your shop…
        </Text>
      </SafeAreaView>
    );
  if (session.phase === 'error')
    return (
      <SafeAreaView
        style={{ flex: 1, justifyContent: 'center', backgroundColor: theme.colors.background }}
      >
        <ErrorState
          message={session.error ?? 'Could not connect to the PC.'}
          onRetry={session.retry}
        />
        <View style={{ padding: 16, gap: 12 }}>
          <AppButton
            label="Change PC connection"
            variant="secondary"
            onPress={() => void session.changeConnection()}
          />
          <AppButton
            label={detailsOpen ? 'Hide details' : 'Connection details'}
            icon="pulse-outline"
            variant="secondary"
            onPress={() => setDetailsOpen((value) => !value)}
          />
        </View>
        {detailsOpen && (
          <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }}>
            <ConnectionLogPanel limit={12} />
          </ScrollView>
        )}
      </SafeAreaView>
    );
  const base = appTheme.name === 'dark' ? DarkTheme : DefaultTheme;
  // Screens stay see-through so the themed page colour shows; bars use the app colours.
  const navigationTheme = {
    ...base,
    colors: { ...base.colors, background: 'transparent', card: appTheme.colors.card!, border: appTheme.colors.border!, text: appTheme.colors.foreground!, primary: appTheme.colors.primary! },
  };
  return (
    <NavigationThemeProvider value={navigationTheme}>
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}>
      <Stack.Screen name="index" />
      <Stack.Protected guard={session.phase === 'setup' || session.phase === 'login'}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={session.phase === 'branch'}>
        <Stack.Screen name="branches" />
      </Stack.Protected>
      <Stack.Protected guard={session.phase === 'update'}>
        <Stack.Screen name="update-required" />
      </Stack.Protected>
      <Stack.Protected guard={session.phase === 'ready'}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="scan"
          options={{
            presentation: 'modal',
            headerShown: true,
            header: () => <BranchHeader menu={false} />,
            title: 'Scan product',
            headerTintColor: theme.colors.brand,
          }}
        />
      </Stack.Protected>
    </Stack>
    </NavigationThemeProvider>
  );
}
function ThemedStatusBar() {
  return <StatusBar style={useTheme().name === 'dark' ? 'light' : 'dark'} />;
}
export default function RootLayout() {
  // The PC's typeface. Until it loads (a few ms from the APK) the splash stays.
  const [fontsLoaded, fontError] = useFonts({
    PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold,
    PlusJakartaSans_800ExtraBold,
    NotoSansArabic_400Regular,
  });
  if (!fontsLoaded && !fontError) return null;
  return (
    <SafeAreaProvider>
      <ThemeProvider>
      <KeyboardProvider>
        <QueryProvider>
          <SessionProvider>
            <SecurityProvider>
            <CloudSyncRuntime />
            <SecurityGate>
            <GlassBackdrop>
              <Navigation />
            </GlassBackdrop>
            <UpdateAlerts />
            <ThemedStatusBar />
            <PortalHost />
            </SecurityGate>
            {/* Above the lock: it shows no shop data, and a locked phone must still be told to restart. */}
            <UpdateBanner />
            </SecurityProvider>
          </SessionProvider>
        </QueryProvider>
      </KeyboardProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
