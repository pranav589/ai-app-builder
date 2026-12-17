// Expo native modules and React Native APIs, as the preview runs them.
// Anything that needs system UI (alerts, share sheet, Face ID, permission
// prompts, notifications) is drawn by the host around the device, so it
// looks like the real OS and works the same on every screen.

import * as React from "react"
import * as RNW from "react-native-web"
import { config, rpc, dataArrived, dataStore } from "../bridge"

type AlertButton = { text?: string; style?: "default" | "cancel" | "destructive"; onPress?: () => void }

export const Alert = {
  alert(title: string, message?: string, buttons?: AlertButton[]) {
    const list: AlertButton[] = buttons?.length ? buttons : [{ text: "OK" }]
    void rpc<number>("ui.alert", { title, message, buttons: list.map((b) => ({ text: b.text ?? "OK", style: b.style ?? "default" })) }).then((i) =>
      list[i]?.onPress?.()
    )
  },
  prompt(title: string, message?: string) {
    Alert.alert(title, message)
  },
}

export const ActionSheetIOS = {
  showActionSheetWithOptions(
    opts: { options: string[]; cancelButtonIndex?: number; destructiveButtonIndex?: number | number[]; title?: string; message?: string },
    cb: (index: number) => void
  ) {
    void rpc<number>("ui.actionSheet", opts as unknown as Record<string, unknown>).then(cb)
  },
}

export const Share = {
  share: async (content: { message?: string; title?: string; url?: string }) => {
    const ok = await rpc<boolean>("native", { kind: "share", text: content.message ?? content.title ?? content.url ?? config.appName })
    return { action: ok ? "sharedAction" : "dismissedAction" }
  },
  sharedAction: "sharedAction",
  dismissedAction: "dismissedAction",
}

function openUrl(url: string) {
  const kind = url.startsWith("tel:") ? "call" : url.startsWith("mailto:") ? "email" : "link"
  return rpc<boolean>("native", { kind, arg: url.replace(/^(tel:|mailto:)/, "") }).then(() => true)
}

export const Linking = {
  ...RNW.Linking,
  openURL: openUrl,
  canOpenURL: async () => true,
  openSettings: async () => void rpc("ui.toast", { text: "Opens Settings on a device" }),
  createURL: (path: string) => `${config.appName.toLowerCase().replace(/\W+/g, "")}://${path.replace(/^\//, "")}`,
  addEventListener: () => ({ remove() {} }),
  getInitialURL: async () => null,
  getLinkingURL: () => null,
  useURL: () => null,
  useLinkingURL: () => null,
  parse: (url: string) => {
    const u = new URL(url, "app://preview/")
    return { scheme: u.protocol.replace(":", ""), hostname: u.hostname || null, path: u.pathname.replace(/^\//, "") || null, queryParams: Object.fromEntries(u.searchParams) }
  },
}

export const Vibration = {
  vibrate: () => void rpc("native", { kind: "haptic" }),
  cancel: () => {},
}

export const Platform = {
  ...RNW.Platform,
  OS: config.platform,
  isPad: false,
  isTV: false,
  // iOS 26 because the preview draws Liquid Glass; Android 14.
  Version: config.platform === "ios" ? "26.0" : 34,
  select: <T,>(o: Record<string, T>) => (config.platform in o ? o[config.platform] : "native" in o ? o.native : o.default),
}

// ---------------------------------------------------------------- expo-haptics

export const Haptics = {
  impactAsync: async (style?: string) => void rpc("native", { kind: "haptic", arg: style === "heavy" ? "heavy" : "light" }),
  notificationAsync: async () => void rpc("native", { kind: "haptic" }),
  selectionAsync: async () => void rpc("native", { kind: "haptic" }),
  performAndroidHapticsAsync: async () => void rpc("native", { kind: "haptic" }),
  AndroidHaptics: { Confirm: "confirm", Reject: "reject", Gesture_Start: "gesture-start", Gesture_End: "gesture-end", Keyboard_Tap: "keyboard-tap", Clock_Tick: "clock-tick", Context_Click: "context-click", Drag_Start: "drag-start", Long_Press: "long-press", Segment_Tick: "segment-tick", Segment_Frequent_Tick: "segment-frequent-tick", Toggle_On: "toggle-on", Toggle_Off: "toggle-off", Virtual_Key: "virtual-key", Virtual_Key_Release: "virtual-key-release", No_Haptics: "no-haptics" },
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy", Soft: "soft", Rigid: "rigid" },
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
}

// ---------------------------------------------------------------- expo-image-picker

function pickImage(capture: boolean) {
  return new Promise<{ canceled: boolean; assets: { uri: string; width: number; height: number; fileName: string; mimeType: string; type: "image" }[] | null }>(
    (resolve) => {
      const input = document.createElement("input")
      input.type = "file"
      input.accept = "image/*"
      if (capture) input.setAttribute("capture", "environment")
      input.style.display = "none"
      let settled = false
      const done = (v: Parameters<typeof resolve>[0]) => {
        if (settled) return
        settled = true
        input.remove()
        resolve(v)
      }
      input.addEventListener("change", () => {
        const f = input.files?.[0]
        if (!f) return done({ canceled: true, assets: null })
        if (f.size > 6 * 1024 * 1024) {
          void rpc("ui.toast", { text: "Pick an image under 6 MB", tone: "error" })
          return done({ canceled: true, assets: null })
        }
        const reader = new FileReader()
        reader.onload = () => {
          const uri = String(reader.result)
          const img = new Image()
          img.onload = () => done({ canceled: false, assets: [{ uri, width: img.naturalWidth, height: img.naturalHeight, fileName: f.name, mimeType: f.type, type: "image" }] })
          img.onerror = () => done({ canceled: false, assets: [{ uri, width: 0, height: 0, fileName: f.name, mimeType: f.type, type: "image" }] })
          img.src = uri
        }
        reader.readAsDataURL(f)
      })
      input.addEventListener("cancel", () => done({ canceled: true, assets: null }))
      document.body.appendChild(input)
      input.click()
    }
  )
}

const granted = { status: "granted", granted: true, canAskAgain: true, expires: "never" }

export const ImagePicker = {
  launchImageLibraryAsync: () => pickImage(false),
  launchCameraAsync: () => pickImage(true),
  requestMediaLibraryPermissionsAsync: async () => granted,
  requestCameraPermissionsAsync: async () => granted,
  getMediaLibraryPermissionsAsync: async () => granted,
  getCameraPermissionsAsync: async () => granted,
  useMediaLibraryPermissions: () => [granted, async () => granted],
  useCameraPermissions: () => [granted, async () => granted],
  MediaTypeOptions: { Images: "Images", Videos: "Videos", All: "All" },
  MediaType: { Images: "images", Videos: "videos" },
  PermissionStatus: { GRANTED: "granted", DENIED: "denied", UNDETERMINED: "undetermined" },
}

// ---------------------------------------------------------------- expo-location

let lastLocation: { latitude: number; longitude: number; label: string } | null = null

export const Location = {
  requestForegroundPermissionsAsync: async () => {
    const ok = await rpc<boolean>("native", { kind: "permission", arg: "location" })
    return ok ? granted : { status: "denied", granted: false, canAskAgain: false, expires: "never" }
  },
  getForegroundPermissionsAsync: async () => granted,
  getCurrentPositionAsync: async () => {
    const res = await rpc<{ latitude: number; longitude: number; label: string } | null>("native", { kind: "location" })
    lastLocation = res ?? { latitude: 37.7749, longitude: -122.4194, label: "San Francisco" }
    return { coords: { latitude: lastLocation.latitude, longitude: lastLocation.longitude, accuracy: 12, altitude: null, heading: null, speed: null }, timestamp: Date.now() }
  },
  getLastKnownPositionAsync: async () => (lastLocation ? { coords: { latitude: lastLocation.latitude, longitude: lastLocation.longitude, accuracy: 12 }, timestamp: Date.now() } : null),
  reverseGeocodeAsync: async () => [{ name: lastLocation?.label ?? "Current location", city: lastLocation?.label ?? "Current location", region: "", country: "", street: null, postalCode: null, isoCountryCode: null }],
  watchPositionAsync: async () => ({ remove() {} }),
  hasServicesEnabledAsync: async () => true,
  getBackgroundPermissionsAsync: async () => granted,
  requestBackgroundPermissionsAsync: async () => granted,
  geocodeAsync: async () => [{ latitude: lastLocation?.latitude ?? 37.7749, longitude: lastLocation?.longitude ?? -122.4194, accuracy: 12 }],
  useForegroundPermissions: () => [granted, async () => granted, async () => granted] as const,
  PermissionStatus: { GRANTED: "granted", DENIED: "denied", UNDETERMINED: "undetermined" },
  LocationAccuracy: { Lowest: 1, Low: 2, Balanced: 3, High: 4, Highest: 5, BestForNavigation: 6 },
  Accuracy: { Lowest: 1, Low: 2, Balanced: 3, High: 4, Highest: 5, BestForNavigation: 6 },
}

// ---------------------------------------------------------------- expo-local-authentication

export const LocalAuthentication = {
  hasHardwareAsync: async () => true,
  isEnrolledAsync: async () => true,
  supportedAuthenticationTypesAsync: async () => [2],
  getEnrolledLevelAsync: async () => 3,
  authenticateAsync: async () => {
    const ok = await rpc<boolean>("native", { kind: "biometric" })
    return ok ? { success: true } : { success: false, error: "user_cancel" }
  },
  cancelAuthenticate: async () => {},
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
}

// ---------------------------------------------------------------- expo-notifications

let notificationsGranted = false
const notifPermission = async () => {
  if (!notificationsGranted) notificationsGranted = await rpc<boolean>("native", { kind: "permission", arg: "notifications" })
  return notificationsGranted ? granted : { status: "denied", granted: false, canAskAgain: false, expires: "never" }
}

export const Notifications = {
  requestPermissionsAsync: notifPermission,
  getPermissionsAsync: async () => (notificationsGranted ? granted : { status: "undetermined", granted: false, canAskAgain: true, expires: "never" }),
  setNotificationHandler: () => {},
  setNotificationChannelAsync: async () => null,
  scheduleNotificationAsync: async (req: { content?: { title?: string; body?: string } }) => {
    await rpc("native", { kind: "notify", arg: req?.content?.body ?? "", text: req?.content?.title ?? config.appName })
    return `n-${Date.now()}`
  },
  cancelScheduledNotificationAsync: async () => {},
  cancelAllScheduledNotificationsAsync: async () => {},
  getAllScheduledNotificationsAsync: async () => [],
  addNotificationReceivedListener: () => ({ remove() {} }),
  addNotificationResponseReceivedListener: () => ({ remove() {} }),
  removeNotificationSubscription: () => {},
  getBadgeCountAsync: async () => 0,
  setBadgeCountAsync: async () => true,
  getNotificationChannelsAsync: async () => [],
  getNotificationChannelAsync: async () => null,
  deleteNotificationChannelAsync: async () => {},
  getPresentedNotificationsAsync: async () => [],
  dismissNotificationAsync: async () => {},
  dismissAllNotificationsAsync: async () => {},
  getLastNotificationResponseAsync: async () => null,
  useLastNotificationResponse: () => null,
  getDevicePushTokenAsync: async () => ({ type: config.platform === "ios" ? "ios" : "android", data: "preview-device-token" }),
  addPushTokenListener: () => ({ remove() {} }),
  PermissionStatus: { GRANTED: "granted", DENIED: "denied", UNDETERMINED: "undetermined" },
  AndroidNotificationPriority: { MIN: "min", LOW: "low", DEFAULT: "default", HIGH: "high", MAX: "max" },
  DEFAULT_ACTION_IDENTIFIER: "expo.modules.notifications.actions.DEFAULT",
  getExpoPushTokenAsync: async () => ({ data: "ExponentPushToken[preview]" }),
  AndroidImportance: { DEFAULT: 3, HIGH: 4, MAX: 5 },
  SchedulableTriggerInputTypes: { DATE: "date", TIME_INTERVAL: "timeInterval", DAILY: "daily", WEEKLY: "weekly", CALENDAR: "calendar" },
}

// ---------------------------------------------------------------- small ones

export const Clipboard = {
  setStringAsync: async (text: string) => {
    await rpc("native", { kind: "copy", arg: text })
    return true
  },
  getStringAsync: async () => "",
  hasStringAsync: async () => false,
  getUrlAsync: async () => "",
  setUrlAsync: async () => {},
  hasUrlAsync: async () => false,
  getImageAsync: async () => null,
  setImageAsync: async () => {},
  hasImageAsync: async () => false,
  addClipboardListener: () => ({ remove() {} }),
  removeClipboardListener: () => {},
  isPasteButtonAvailable: false,
}

export const Sharing = {
  isAvailableAsync: async () => true,
  shareAsync: async (url: string) => void (await rpc("native", { kind: "share", text: url })),
  useIncomingShare: () => ({ resolvedSharedPayloads: [], sharedPayloads: [], clearSharedPayloads() {}, isResolving: false, error: null, refresh() {} }),
  getSharedPayloads: () => [],
  getResolvedSharedPayloadsAsync: async () => [],
  clearSharedPayloads: () => {},
}

export const Constants = {
  expoConfig: { name: config.appName, slug: config.appName.toLowerCase().replace(/\W+/g, "-"), version: "1.0.0" },
  appOwnership: "expo",
  AppOwnership: { Expo: "expo" },
  ExecutionEnvironment: { Bare: "bare", Standalone: "standalone", StoreClient: "storeClient" },
  UserInterfaceIdiom: { Handset: "handset", Tablet: "tablet", Desktop: "desktop", TV: "tv" },
  platform: { ios: config.platform === "ios" ? {} : undefined, android: config.platform === "android" ? {} : undefined },
  statusBarHeight: config.device.insets.top,
}

// The app's faces are @font-face rules in the frame (previewFontCss), loaded by the browser on first use. Reporting them
// as loaded only once they are keeps the preview like the phone, where text is not drawn until its font is in.
// The backend's render gate runs these shims in jsdom, which has no FontFaceSet: there every face counts as loaded.
const faceReady = (name: string) => !("fonts" in document) || document.fonts.check(`16px "${name}"`)
const loadFaces = async (faces: Record<string, unknown>) => {
  if (!("fonts" in document)) return
  await Promise.all(Object.keys(faces).map((name) => document.fonts.load(`16px "${name}"`).catch(() => [])))
}

export const Font = {
  useFonts: (faces: Record<string, unknown>) => {
    const [loaded, setLoaded] = React.useState(() => Object.keys(faces).every(faceReady))
    React.useEffect(() => {
      void loadFaces(faces).then(() => setLoaded(true))
      // eslint-disable-next-line react-hooks/exhaustive-deps -- the face set is fixed for an app
    }, [])
    return [loaded, null] as const
  },
  loadAsync: loadFaces,
  isLoaded: faceReady,
  isLoading: () => false,
  getLoadedFonts: () => [] as string[],
  unloadAsync: async () => {},
  unloadAllAsync: async () => {},
}

export const SplashScreen = {
  preventAutoHideAsync: async () => true,
  hideAsync: async () => true,
  hide: () => {},
  setOptions: () => {},
}

const storageKey = (k: string) => `asyncStorage:${k}`
export function makeAsyncStorage() {
  const settings = async () => {
    await dataArrived
    return dataStore.get().settings
  }
  // Kept here too until the host's next snapshot, so a value just written reads back (a session right after sign-in).
  const write = (k: string, value: string | null) => {
    const data = dataStore.get()
    dataStore.set({ ...data, settings: { ...data.settings, [storageKey(k)]: value } })
    return rpc<void>("kv.set", { key: storageKey(k), value })
  }
  const api = {
    getItem: async (k: string) => {
      const v = (await settings())[storageKey(k)]
      return typeof v === "string" ? v : null
    },
    setItem: (k: string, v: string) => write(k, v),
    removeItem: (k: string) => write(k, null),
    mergeItem: async (k: string, v: string) => {
      const cur = await api.getItem(k)
      return api.setItem(k, JSON.stringify({ ...(cur ? JSON.parse(cur) : {}), ...JSON.parse(v) }))
    },
    getAllKeys: async () => Object.entries(await settings()).filter(([k, v]) => k.startsWith("asyncStorage:") && v !== null).map(([k]) => k.slice(13)),
    multiGet: async (keys: string[]) => Promise.all(keys.map(async (k) => [k, await api.getItem(k)] as const)),
    multiSet: async (pairs: [string, string][]) => void (await Promise.all(pairs.map(([k, v]) => api.setItem(k, v)))),
    multiRemove: async (keys: string[]) => void (await Promise.all(keys.map((k) => api.removeItem(k)))),
    clear: async () => void (await Promise.all((await api.getAllKeys()).map((k) => api.removeItem(k)))),
  }
  return { ...api, useAsyncStorage: (k: string) => ({ getItem: () => api.getItem(k), setItem: (v: string) => api.setItem(k, v), removeItem: () => api.removeItem(k), mergeItem: (v: string) => api.mergeItem(k, v) }) }
}
