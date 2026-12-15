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

## Compare side by side

| Area | What to look for |
|---|---|
| Colours and status bar | Status bar icon colour follows the app (`<StatusBar style>`); background and surfaces match |
| Tab bar | Android: 80 high, 64×32 indicator, 12 label. iOS: floating capsule. Colours from the app theme in dark mode too |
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
- Android `boxShadow` support is assumed from the project's React Native version and not yet confirmed on a device.
- Blurhash and thumbhash placeholders have no preview rendering.
- There is no automated screenshot diff yet; the browser-based responsive gate (Phase 5 of the responsive plan) is the
  place to add one.
