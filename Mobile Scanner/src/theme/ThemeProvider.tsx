import * as SecureStore from 'expo-secure-store';
import { useColorScheme as useNativeWindScheme, vars } from 'nativewind';
import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { Platform, useColorScheme, View } from 'react-native';
import { cssVars, palettes, type ThemeName } from './palette';

export type ThemePreference = 'auto' | 'light' | 'dark';
const KEY = 'homeconnect.theme.v1';
/** Light until every screen group is redesigned, then Auto (see the redesign spec). */
export const DEFAULT_PREFERENCE: ThemePreference = 'light';

type ThemeContext = {
  preference: ThemePreference;
  setPreference: (value: ThemePreference) => void;
  name: ThemeName;
  /** Resolved hex colours (`colors['slate-500']`, `colors.primary`) for icons and StyleSheet code. */
  colors: Record<string, string>;
};
const Context = createContext<ThemeContext>({
  preference: DEFAULT_PREFERENCE,
  setPreference: () => {},
  name: 'light',
  colors: palettes.light,
});

export function ThemeProvider({ children }: PropsWithChildren) {
  const system = useColorScheme();
  const { setColorScheme } = useNativeWindScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>(DEFAULT_PREFERENCE);
  useEffect(() => {
    void SecureStore.getItemAsync(KEY)
      .then((saved) => {
        if (saved === 'auto' || saved === 'light' || saved === 'dark') setPreferenceState(saved);
      })
      .catch(() => {});
  }, []);
  const name: ThemeName = preference === 'auto' ? (system === 'dark' ? 'dark' : 'light') : preference;
  useEffect(() => {
    setColorScheme(name);
    // Web portals (menus) render outside the root view: give the page the variables too.
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const root = document.documentElement;
      for (const [key, value] of Object.entries(cssVars(name))) root.style.setProperty(key, value);
      root.style.colorScheme = name;
      root.style.backgroundColor = palettes[name].background!;
    }
  }, [name, setColorScheme]);
  const style = useMemo(() => vars(cssVars(name)), [name]);
  const value = useMemo<ThemeContext>(
    () => ({
      preference,
      name,
      colors: palettes[name],
      setPreference: (next) => {
        setPreferenceState(next);
        void SecureStore.setItemAsync(KEY, next).catch(() => {});
      },
    }),
    [preference, name]
  );
  return (
    <Context.Provider value={value}>
      <View style={[{ flex: 1 }, style]}>{children}</View>
    </Context.Provider>
  );
}

export const useTheme = () => useContext(Context);
export const useColors = () => useContext(Context).colors;
