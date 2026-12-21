import { Tabs, useRouter } from 'expo-router';
import { FONT_SCALE_CAP } from '../../src/components/ui/text';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GlassPanel } from '../../src/components/ui/glass';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { BranchHeader } from '../../src/navigation/BranchHeader';
import { useColors } from '../../src/theme/ThemeProvider';
const icons = {
  home: 'home-outline',
  sell: 'people-outline',
  stock: 'cube-outline',
  suppliers: 'business-outline',
  more: 'grid-outline',
} as const;
export default function TabLayout() {
  const router = useRouter(),
    insets = useSafeAreaInsets();
  const colors = useColors();
  // Five slots share 360 dp (72 each): one size for every label, capped by FONT_SCALE_CAP,
  // so "Customers" is not smaller than "Home".
  const labelSize = 11;
  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenOptions={({ route }) => ({
          header: () => <BranchHeader />,
          // Opaque scenes: a see-through scene let the inactive tab show through.
          sceneStyle: { backgroundColor: colors.background },
          tabBarActiveTintColor: colors.primary,
          tabBarInactiveTintColor: colors['muted-foreground'],
          // Frosted glass bar, like the header and the PC sidebar.
          tabBarBackground: () => <GlassPanel style={StyleSheet.absoluteFill} />,
          tabBarStyle: {
            height: 68 + insets.bottom,
            paddingTop: 8,
            paddingBottom: insets.bottom + 6,
            backgroundColor: 'transparent',
            borderTopColor: colors.border,
            borderTopWidth: 1,
            elevation: 0,
          },
          tabBarItemStyle: { paddingHorizontal: 0 },
          tabBarLabel: ({ color, children }) => (
            <Text
              maxFontSizeMultiplier={FONT_SCALE_CAP}
              numberOfLines={1}
              style={{ color, fontSize: labelSize, fontFamily: 'PlusJakartaSans_600SemiBold', marginTop: 2, maxWidth: '100%', includeFontPadding: false }}
            >
              {children}
            </Text>
          ),
          // Material 3 navigation bar: a soft pill behind the active icon,
          // filled icon when active, outline when not.
          tabBarIcon: ({ color, focused }) => {
            const outline = icons[route.name as keyof typeof icons] ?? 'ellipse-outline';
            const name = (
              focused ? outline.replace('-outline', '') : outline
            ) as keyof typeof Ionicons.glyphMap;
            return (
              <View
                style={{
                  width: 56,
                  height: 30,
                  borderRadius: 999,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: focused ? colors.accent : 'transparent',
                }}
              >
                <Ionicons name={name} color={color} size={22} />
              </View>
            );
          },
        })}
      >
        <Tabs.Screen name="home" options={{ title: 'Home' }} />
        <Tabs.Screen name="sell" options={{ title: 'Customers' }} />
        <Tabs.Screen
          name="scan-tab"
          options={{
            title: 'Scan',
            // The centre button opens the full-screen scanner instead of a tab.
            tabBarButton: () => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Scan a product"
                onPress={() => router.push('/scan')}
                style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
              >
                {({ pressed }) => (
                  <View
                    style={{
                      width: 56,
                      height: 56,
                      marginTop: -18,
                      borderRadius: 28,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: colors.primary,
                      borderWidth: 4,
                      borderColor: colors.card,
                      elevation: 6,
                      shadowColor: colors.primary,
                      shadowOpacity: 0.35,
                      shadowRadius: 10,
                      shadowOffset: { width: 0, height: 4 },
                      opacity: pressed ? 0.8 : 1,
                    }}
                  >
                    <Ionicons name="scan" color="#ffffff" size={26} accessible={false} />
                  </View>
                )}
              </Pressable>
            ),
          }}
        />
        <Tabs.Screen name="stock" options={{ title: 'Stock' }} />
        <Tabs.Screen name="suppliers" options={{ title: 'Suppliers' }} />
        {/* Reports and settings open from the header menu button. */}
        <Tabs.Screen name="more" options={{ title: 'More', href: null }} />
      </Tabs>
    </View>
  );
}
