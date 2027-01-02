# Maps in published apps: what is left to build

Written 2027-01-01. Nothing on this page is built yet.

## Possible replacement: MapLibre with OpenFreeMap (tried 2027-01-01)

Free, with no key and no card, so none of the key work below would be needed. Tried in Tendril app version 6 (Android
emulator) with `@maplibre/maplibre-react-native` 11.5.3 and OpenFreeMap's `liberty` and `dark` styles. Passed: streets and
labels, markers made of normal views, taps on a marker and on the map, a route line, moving the camera, a moving marker,
changing style, returning from the background, and losing and regaining the connection. Not tried: a real phone, an
iPhone, a published build.

If we switch: a platform map module the AI uses instead of `react-native-maps`, a browser preview for it, a lighter dark
style (OpenFreeMap's is hard to read), and converting existing map apps. It doesn't run in Expo Go, so a map app opens in
the Tendril app; on an iPhone that leaves no preview until there is an iPhone Tendril app. OpenFreeMap promises no uptime;
the style address should be changeable without a new build. The package adds location permissions to the Android app.

The rest of this page is the Google route.

## Today

| Where the app runs | Map | Key |
|---|---|---|
| Expo Go | works | Expo's own |
| Tendril app on Android, from version 6 | opens, but blank until the key is replaced (last section) | Tendril's `GOOGLE_MAPS_ANDROID_API_KEY`, put in when that app is built |
| Published Android app (APK, Play Store, export) | **closes the app when the map opens** | none |
| Published iPhone app | should work: `react-native-maps` uses Apple Maps there, which needs no key. Not tried | none |

Tendril's own key can't be reused: a key ships inside the app, every creator's map use would be on Tendril's bill, and a
restricted key only works for the packages and certificates listed on it. **Each creator brings their own key**, as with Firebase.

## What the creator has to do (the screen should walk them through it)

1. In Google Cloud, create a project, turn on **billing** (Google requires it for this SDK) and enable **Maps SDK for Android**.
2. Create an API key. Under API restrictions, allow only Maps SDK for Android.
3. Under application restrictions, choose Android apps and add the app's package with a SHA-1 fingerprint for **each** certificate it is signed with:
   - the Expo build keystore (Expo project → Credentials), for the APK;
   - the Play app signing key (Play Console → App integrity), which exists only after the first upload to Play. Forgetting it gives a map that works in the APK and is blank from the Play Store.
4. Paste the key in Tendril. A Maps demo key is for prototypes only, never for a published app.

## What to change in Tendril (same path as `google-services.json`)

1. **Store it.** A `google_maps_android_key` column on `project_store_settings` (`backend/db/schema.ts`), with a migration. It isn't a secret (every installed app carries it), but keep it out of logs.
2. **Check it.** In `backend/src/services/store/`: a text that starts with `AIza` and is 39 characters long. Whether its restrictions are right can't be read from the key; say so.
3. **Put it in the build.** `applyStoreSettings` (`store/apply.ts`) adds `["react-native-maps", { "androidGoogleMapsApiKey": key }]` to `plugins`, only when the app uses `react-native-maps`. It must be the package's own plugin: `android.config.googleMaps` is ignored. Write the value itself, since `app.json` can't read environment variables.
4. **One place for every route.** APK, Play build, GitHub sync and ZIP export take their `app.json` from `store-settings.service.ts`; check each one carries the key. Leave it out of templates and remixes, so nobody gets another person's key.
5. **New build, not an update.** The key is native config, so `nativeConfigHash` changes and the creator is told a new build is needed. Cover that with a test.
6. **Ask for it.** A "Google Maps" card in the workspace's Integrations panel, shown when the app has a map, with the package and steps above; the settings route and `shared/api-types.ts` carry the field.
7. **Warn before publishing.** In `shared/app-project/store-readiness.ts`, an Android app with a map and no key is a **blocking** item, not a warning like push: the app closes when the map opens.
8. **Don't crash without a key.** Worth doing first, since it also protects exports: a map wrapper in the kit that shows a plain "Map unavailable" card on Android when the build has no key. It can't catch a key Google refuses: that map is simply blank.
9. **Tell the AI.** The maps line in `agent/prompts.ts` should say that a published Android app needs the creator's key, so the assumptions mention it.
10. **Docs.** `architecture.md`, `codebase-walkthrough.md`, `api-reference.md`.

If apps should ever show Google's map on iPhone too, that needs a second key (`iosGoogleMapsApiKey`, Maps SDK for iOS). Apple Maps is the simpler default.

## How to test it

- APK on an Android phone: with the key, without it, and with a key restricted to the wrong fingerprint.
- The Play internal testing track, because Google signs that build with a different certificate.
- An iPhone build.
- An export built from the ZIP.

Sources: [Expo: react-native-maps](https://docs.expo.dev/versions/latest/sdk/map-view/), [Maps SDK billing](https://developers.google.com/maps/documentation/android-sdk/usage-and-billing), [API keys](https://developers.google.com/maps/documentation/android-sdk/get-api-key), [demo key](https://developers.google.com/maps/demo-key).

## Tendril app test

2027-01-01, version 6 on an Android emulator, with the key that was in `backend/.env`: a screen with a map opens instead of
closing the app, but the map is blank. Google answers "Authorization failure" for the key. Google's demo key page lists the
JavaScript map and web services, not Maps SDK for Android, so a demo key most likely can't draw this map.

To fix it: a standard key from a Google Cloud project with billing on and Maps SDK for Android enabled, restricted to the
package `in.co.tendril.preview` and the SHA-1 fingerprint `44:EB:44:A2:08:DC:07:63:A9:B6:A2:06:94:D3:A8:B9:90:E3:32:12`. Then
build again (version 6 was never uploaded, so the number can stay). The same answer shows up in `adb logcat`: search for "Google Maps Android API".
