# Preview ↔ phone parity checklist

The preview is react-native-web; the phone runs native views. The goal is that an app looks almost the same in both.
Run this before a release that touches the kit (`backend/src/services/app-project/kit*.ts`) or the preview shims
(`frontend/preview-runtime/`).

## Setup

1. Put `backend/eval/fixtures/parity-home.tsx.txt` in a project as `components/ParityHome.tsx`, and render
   `<ParityHome />` from the first tab's screen. (`backend/eval/__tests__/parity-fixture.test.ts` keeps it
   type-checking and covering every kit component.)
2. Open the preview at the profile that matches the phone: Pixel 10 or Galaxy S25 for an Android phone, iPhone 17 or
   16 for an iPhone. Turn "Large text" on for the second pass.
3. Open the same project on the phone (Expo Go / the dev client) in light and dark mode.

## What the preview draws per platform

The preview picks the platform's own look for: `Switch`, `ActivityIndicator`, pull to refresh, the system font (Inter for iOS, or the real San Francisco on an Apple computer; Roboto for Android), the typed-text size in large-text mode, the on-screen keyboard (with the `Keyboard` events the kit's footer lift listens for), and the navigation header (iOS centred, Android 56dp with a left-aligned title). `backend/scripts/preview-shot.ts` renders a screen at both so they can be looked at together:

```
npx tsx backend/scripts/preview-shot.ts <screen.tsx> <out-prefix> [--pull | --focus]
```

On Android, `modal`, `pageSheet` and `fullScreenModal` screens are full-screen pushes (only `formSheet` and `transparentModal` float), using the Android 13+ push transition. On iOS 26 the tab bar floats over the content, which scrolls under it. Alerts, share sheets and the biometric prompt are drawn in Material style for Android. `Platform.Version` is 26.0 on iOS and 34 on Android.

Run `npx tsx backend/scripts/shim-coverage.ts` after changing a shim or upgrading Expo: it lists package exports the preview lacks. The remaining gaps are internals or rarely used APIs (expo-router's router internals, background location, notification categories, `react-native-screens` components).

Approximate, not measured on a phone: the Android switch track strength, the keyboard heights (they follow typical Gboard and iOS values) and the Android spinner colour when an app gives none.

## Automated check on an Android emulator

```
npx tsx backend/scripts/parity.ts [out-dir]
```

Boot an Android emulator first (and run `npm run device:deps` once). The script draws the parity fixture in the preview at the emulator's size and insets, and in Expo Go on the emulator, then lists every text or labelled control that starts more than 4 dp away from where the preview drew it. It also saves both screenshots, which show what positions can't (the photo is a gradient in the preview because the sandbox has no network; the status bar and navigation bar are the host's, not the runtime's). Only the first screenful is compared, and tab labels differ in the report by design (the phone reports the whole tab item). Found this way and fixed: on Android `measureInWindow` measures from below the status bar (the kit's Hero back button and keyboard lift were off by the bar), the Material bar caps a tab at 168 dp, and Android tab icons do not switch to a filled glyph when selected; the preview now reports the same.

## Compare side by side

| Area | What to look for |
|---|---|
| Colours and status bar | Status bar icon colour follows the app (`<StatusBar style>`); background and surfaces match |
| Tab bar | Android: 80 high, 64×32 indicator, 12 label. iOS: floating capsule. Changing tabs: iOS cross-fades, Android fades in with a slight rise (`TabEntrance` in the compiled layout). Colours from the app theme in dark mode too |
| Fonts and wrapping | Same lines break at the same words; no title wraps on the phone that fits in the preview |
| Icons | Same glyph and weight (Ionicons only) |
| Gradients and scrims | Hero scrim fades smoothly from the bottom; the primary gradient runs the same diagonal on a wide card |
| Blur | iOS blurs; Android shows only a tint |
| Shadows | `shadow.sm/md/lg` visible on Android as well as iOS (needs `boxShadow` support in the project's React Native) |
| Image cropping | `cover` and `contain` crop alike; the placeholder gradient shows while a photo loads, then fades in |
| Spacing at the insets | Nothing under the status bar or the home indicator / navigation bar; the footer clears the bar |
| Hairlines | Borders are one physical pixel, not two |

Record each difference as either "fix the preview shim" or "change the kit so both draw the same", and note which in
the commit. Never leave a difference unexplained.

## Known gaps

- iOS tab bar and Liquid Glass metrics are approximated, not measured against an iOS 26 device.
- Android `boxShadow`: supported by React Native 0.88 (outset from API 28, inset from API 29); not yet looked at on a device.
- iOS tab screens: the compiled tabs layout turns off the native automatic scroll-view insets (`disableAutomaticContentInsets`) because the kit pads for the safe areas itself. Derived from reading react-native-screens, not yet seen on an iPhone: check the gap above the first element on a tab screen and that the last row clears the tab bar.
- Android tab bar: the compiled tabs layout hides it while the keyboard is open (`NativeTabs hidden`, from `keyboardDidShow`/`keyboardDidHide`), so a form keeps its footer button directly above the keyboard; verified on the emulator. The preview's tab bar honours `hidden` the same way.
- Android `Sheet`: the Modal does not draw behind the navigation bar. Expo Go is not edge-to-edge, so its bottom inset is 0 and a sheet behind the bar put its last row under the gesture bar (seen on the emulator).
- Blurhash and thumbhash placeholders have no preview rendering.
- There is no automated screenshot diff yet; the browser-based responsive gate (Phase 5 of the responsive plan) is the
  place to add one.
