# Mobile app redesign (own look, light + dark)

**Approved direction (2026-11-28):** the phone gets its own look, styled after gluestack-ui pro's dashboard/wallet templates, with a dark and a light theme. Not just colours: every component, every screen, and the lock screen (PIN + fingerprint). Owner reasons: the app feels slow, wordy and spaced out.

## Goals / non-goals
- Compact, data-first screens: big hero figure, grouped small figures, dense lists, pill tabs. No explanation text.
- Light and dark themes; brand stays (logo blue, Plus Jakarta Sans, green = money in, amber = attention, red = overdue).
- Non-goals: new features, data changes, new native modules (every phase must ship over the air).
- Anti-goals: unreadable contrast in dark mode, broken screens in one theme, a forced APK.

## Approach (picked: restyle on the current stack)
1. **Restyle in place (chosen):** theme variables on NativeWind 4, rebuilt `src/components/ui`, then screens group by group. OTA-safe, shippable per phase.
2. Upgrade to NativeWind 5 / Tailwind 4 and gluestack components first: big upgrade before any visible change, new APK. Rejected.
3. Buy gluestack pro and port templates: licence + the same upgrade, generic screens. Rejected.

## Design
- **Theme layer** (`src/theme/`): every colour scale (slate, brand, emerald, amber, orange, red, sky) and every role (background, card, border, …) is a CSS variable set at the app root with NativeWind `vars()`. Light values come from `shared/design-tokens.json`; dark values are the reversed ramps plus tuned roles. Existing `bg-slate-50`, `text-brand-700`, … flip automatically. `white` stays white (text on filled buttons). `useColors()` gives resolved hex for icons and legacy `StyleSheet` code.
- **Preference:** Auto / Light / Dark in Settings, stored on the phone. Default **Light** until every screen group is migrated, then **Auto**.
- **Surfaces:** flat. Background, cards one step up, hairline borders, 20 px card radius, no glass/gradient.
- **Components:** pill buttons; filled inputs (no border, ring on focus); cards; stat tiles; list rows with letter avatars and right-aligned amounts; pill segmented tabs; badges.
- **Shell:** flat header (branch pill, bell, avatar), flat tab bar with a raised Scan button.
- **Lock screen:** logo, PIN dots, a custom numeric keypad, fingerprint/face key on the keypad.

## Phases (each ships on its own)
1. Theme layer + preference + shared components + shell + lock screen + Home.
2. Customers and Sales screens.
3. Stock and Suppliers screens.
4. Reports, Settings, connect/sign-in/branch screens; switch default to Auto; remove legacy `theme.colors`.

Builder's calls: exact dark hex values, spacing scale, icon migration from Ionicons to lucide as screens are touched.
