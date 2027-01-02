# Maps in generated apps

Updated 2027-01-01. Maps need no key, no account and no setup from a creator, in previews and in published apps.

| Where the app runs | Map | Tried |
|---|---|---|
| Browser preview | MapLibre, streets from OpenFreeMap | yes |
| Tendril app on Android, from version 6 | the same | yes, on an emulator |
| Published Android app | the same | **not yet** |
| iPhone (Expo Go and published) | Apple Maps | **not yet** |
| Expo Go on Android | doesn't have MapLibre: the phone is sent to the Tendril app | |

How it works: [architecture.md](architecture.md#maps).

## Before this is deployed

1. Upload the version 6 build of the Tendril app that has MapLibre (`npm run tendril-app -- --upload <apk>`), before the server: projects with a map ask for version 6.
2. On the server: `npm install`, `npm install` in `backend/vendor/type-bundle`, then `npm run device:deps` and `npm run device:runtime`.

## Still to do

- Test a published Android app, an iPhone, and a real Android phone.
- Test an app the AI makes from a prompt that asks for a map.
- **Place search and directions** aren't included. An address becomes a point with `expo-location`'s geocoder; anything more needs a service of its own, usually with a key.
- **Screen readers** on Android don't find the pins (MapLibre adds them outside the part of the screen Android reads), so a screen should list the places too.
- **OpenFreeMap promises no uptime.** The two addresses are at the top of the map module; an app update (no new build) moves an app to another server, such as MapTiler or our own.
- MapLibre adds the location permissions to the Android app, also when the app never asks for a position. Google Play's data form has to match.

## Apps made before this

They draw with `react-native-maps`, which on Android is Google's map: it needs a key inside the app and closes the app without one. An edit
to such a screen is told to use `@/map`. The Tendril app can carry a Google key for them (`GOOGLE_MAPS_ANDROID_API_KEY`).
