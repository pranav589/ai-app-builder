// Native packages the Expo Go app (SDK 58) already contains, with the version Expo pins for them (expo's
// bundledNativeModules.json; a test checks they still match). A project that imports one runs it for real on a phone
// in Expo Go, so the package needs no new app. Built-in packages (ALLOWED_PACKAGES, optional ones) aren't repeated here.

export const EXPO_GO_PACKAGES: Record<string, string> = {
  "@react-native-community/datetimepicker": "9.2.1",
  "@react-native-community/netinfo": "12.0.1",
  "@react-native-community/slider": "5.2.1",
  "@react-native-masked-view/masked-view": "0.3.2",
  "@react-native-picker/picker": "2.11.4",
  "@react-native-segmented-control/segmented-control": "2.5.7",
  "@shopify/flash-list": "2.3.2",
  "@shopify/react-native-skia": "2.14.0",
  "@stripe/stripe-react-native": "0.81.0",
  "react-native-keyboard-controller": "1.22.7",
  "react-native-pager-view": "9.0.7",
  "react-native-svg": "15.16.0",
  "react-native-view-shot": "6.1.1",
  "react-native-webview": "14.0.1",
  "expo-application": "~58.1.2",
  "expo-asset": "~58.0.21",
  "expo-auth-session": "~58.0.18",
  "expo-battery": "~58.0.4",
  "expo-brightness": "~58.0.3",
  "expo-calendar": "~58.0.7",
  "expo-cellular": "~58.0.4",
  "expo-checkbox": "~58.0.2",
  "expo-contacts": "~58.0.11",
  "expo-crypto": "~58.0.8",
  "expo-device": "~58.0.5",
  "expo-document-picker": "~58.0.5",
  "expo-file-system": "~58.0.13",
  "expo-image-manipulator": "~58.0.16",
  "expo-intent-launcher": "~58.0.3",
  "expo-keep-awake": "~58.0.4",
  "expo-localization": "~58.0.5",
  "expo-mail-composer": "~58.0.4",
  "expo-media-library": "~58.0.14",
  "expo-navigation-bar": "~58.0.4",
  "expo-network": "~58.0.5",
  "expo-print": "~58.0.9",
  "expo-screen-capture": "~58.0.6",
  "expo-screen-orientation": "~58.0.4",
  "expo-secure-store": "~58.0.3",
  "expo-sensors": "~58.0.5",
  "expo-sms": "~58.0.3",
  "expo-speech": "~58.0.4",
  "expo-sqlite": "~58.0.17",
  "expo-store-review": "~58.0.3",
  "expo-system-ui": "~58.0.7",
  "expo-tracking-transparency": "~58.1.0",
  "expo-video-thumbnails": "~58.0.3",
  "expo-web-browser": "~58.0.8",
}

/**
 * The catalog packages that also run in the web preview, from their own web build (react-native-web). The browser has no
 * native code, so every other one shows a placeholder there. Kept short on purpose: a package listed here must really work.
 */
/** The Tendril app that first carried the catalog; an older one shows a stand-in for those packages. */
export const CATALOG_SINCE = 2

/** Native packages added to the Tendril app after the catalog: the version it carries and the Tendril app version that first has it. */
export type ReleasedPackages = Record<string, { version: string; since: number }>

/**
 * Popular community libraries every Tendril app from version 5 carries, checked against React Native 0.88 and the New
 * Architecture. They behave like released packages (below): a project that imports one asks for that app, and an older app
 * shows a stand-in. The Nitro modules are what vision-camera and mmkv are built on. react-native-vector-icons is here
 * because many libraries (toastify-react-native among them) use it; its fonts are copied in by plugin.js. Camera permissions
 * come from expo-camera's plugin, Bluetooth's from ble-plx's.
 */
export const COMMUNITY_PACKAGES: ReleasedPackages = {
  "react-native-vision-camera": { version: "5.2.5", since: 5 },
  "react-native-nitro-image": { version: "0.15.2", since: 5 },
  "react-native-nitro-modules": { version: "0.37.2", since: 5 },
  "react-native-mmkv": { version: "4.3.2", since: 5 },
  "react-native-ble-plx": { version: "3.5.1", since: 5 },
  "react-native-image-crop-picker": { version: "0.52.0", since: 5 },
  "react-native-vector-icons": { version: "10.3.0", since: 5 },
}

export const WEB_PACKAGES = ["react-native-svg"]
