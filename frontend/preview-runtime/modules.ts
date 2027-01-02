// A tiny CommonJS loader for the generated project. The host compiles every
// file with Sucrase (TypeScript + JSX -> CommonJS) and sends the result;
// this resolves imports between project files and maps packages to
// react-native-web and the preview's stand-ins for Expo native modules.

import * as React from "react"
import * as ReactDOM from "react-dom"
import * as RNW from "react-native-web"
import * as GestureHandler from "react-native-gesture-handler"
import * as Reanimated from "react-native-reanimated"
import * as Worklets from "react-native-worklets"
import * as Zustand from "zustand"
import * as ZustandMiddleware from "zustand/middleware"
import * as ReactQuery from "@tanstack/react-query"
import * as Supabase from "@supabase/supabase-js"
import Axios from "axios"

import { packageModuleKey } from "@app/shared/app-project/project"
import { hasSizeProp } from "@app/shared/preview/kit-props"
import { isAppOwned, isPlatformOwned } from "@app/shared/verify/ownership"
import { config, dataStore, moduleStore, rpc } from "./bridge"
import { live } from "./edit/live"
import * as api from "./shims/api"
import * as backend from "./shims/backend"
import { FreeMaps } from "./shims/map"
import { LottieView } from "./shims/lottie"
import * as native from "./shims/native"
import * as theme from "./shims/theme"
import * as controls from "./shims/controls"
import * as hardware from "./shims/hardware"
import * as keyboard from "./shims/keyboard"
import { loadNotifications } from "./shims/notifications"
import * as ui from "./shims/ui"
// Filled in by the router module (it needs the loader, so it registers itself).
export const lateModules: Record<string, unknown> = {}

const PIXEL_RATIO = 3

// React Native on Android measures from below the status bar and its window leaves out both bars, whatever the browser
// calls its window or screen: the kit's measurements (a bottom clearance, a hero under the status bar, the keyboard lift)
// are written for that, so the preview reports the same. iOS measures from the screen's top.
const dimensions = (kind: "window" | "screen") => {
  const { width, height, insets, fontScale } = config.device
  return { width, height: kind === "window" && config.platform === "android" ? height - insets.top - insets.bottom : height, scale: PIXEL_RATIO, fontScale }
}
{
  const manager = RNW.UIManager as { measureInWindow: (node: unknown, callback: (x: number, y: number, w: number, h: number) => void) => void }
  const measure = manager.measureInWindow
  manager.measureInWindow = (node, callback) => measure(node, (x, y, w, h) => callback(x, config.platform === "android" ? y - config.device.insets.top : y, w, h))
}

const reactNative = {
  ...RNW,
  Alert: native.Alert,
  ActionSheetIOS: native.ActionSheetIOS,
  Share: native.Share,
  Linking: native.Linking,
  Vibration: native.Vibration,
  Platform: native.Platform,
  // react-native-web has no setColorScheme: the preview draws the app's own theme, so there is nothing to override.
  Appearance: { ...RNW.Appearance, setColorScheme() {} },
  // Phones are 3x; the font scale is the preview's large-text setting. A hairline is one physical pixel, as on a phone.
  PixelRatio: { ...RNW.PixelRatio, get: () => PIXEL_RATIO, getFontScale: () => config.device.fontScale, roundToNearestPixel: (n: number) => Math.round(n * PIXEL_RATIO) / PIXEL_RATIO },
  StyleSheet: { ...RNW.StyleSheet, hairlineWidth: 1 / PIXEL_RATIO },
  Dimensions: { ...RNW.Dimensions, get: dimensions },
  useWindowDimensions: () => dimensions("window"),
  Keyboard: keyboard.Keyboard,
  Text: ui.ScaledText,
  TextInput: ui.ScaledTextInput,
  Switch: controls.Switch,
  ActivityIndicator: controls.ActivityIndicator,
  RefreshControl: controls.RefreshControl,
  ScrollView: controls.withPullToRefresh(RNW.ScrollView),
  FlatList: controls.withPullToRefresh(RNW.FlatList),
  SectionList: controls.withPullToRefresh(RNW.SectionList),
  SafeAreaView: ui.SafeAreaView,
  // Colour lookups have no web equivalent: a platform colour resolves to its fallback and a dynamic one to its light value.
  PlatformColor: (...names: string[]) => names[names.length - 1],
  DynamicColorIOS: (c: { light: string; dark: string }) => c.light,
  PermissionsAndroid: {
    PERMISSIONS: new Proxy({}, { get: (_t, name) => String(name) }),
    RESULTS: { GRANTED: "granted", DENIED: "denied", NEVER_ASK_AGAIN: "never_ask_again" },
    check: async () => true,
    request: async () => "granted",
    requestMultiple: async (names: string[]) => Object.fromEntries(names.map((n) => [n, "granted"])),
  },
  ToastAndroid: { SHORT: 2000, LONG: 3500, TOP: 49, BOTTOM: 81, CENTER: 17, show: (text: string) => void rpc("ui.toast", { text }), showWithGravity: (text: string) => void rpc("ui.toast", { text }), showWithGravityAndOffset: (text: string) => void rpc("ui.toast", { text }) },
  useAnimatedValue: (initial: number) => React.useRef(new RNW.Animated.Value(initial)).current,
  InputAccessoryView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  StatusBar: Object.assign(() => null, {
    setBarStyle() {},
    setBackgroundColor() {},
    setHidden() {},
    get currentHeight() {
      return config.platform === "android" ? config.device.insets.top : 0
    },
  }),
}

const withDefault = <T extends object>(m: T, def: unknown = m) => ({ __esModule: true, ...m, default: def })

// What an added npm package's own JSX compiles to (the automatic runtime), as plain createElement calls.
const jsxRuntime = {
  Fragment: React.Fragment,
  jsx: (type: React.ElementType, { children, ...props }: Record<string, unknown>, key?: React.Key) => React.createElement(type, key === undefined ? props : { ...props, key }, children as React.ReactNode),
  jsxs: (type: React.ElementType, { children, ...props }: Record<string, unknown>, key?: React.Key) =>
    React.createElement(type, key === undefined ? props : { ...props, key }, ...(children as React.ReactNode[])),
}

const PACKAGES: Record<string, () => unknown> = {
  react: () => withDefault(React, React),
  "react/jsx-runtime": () => withDefault(jsxRuntime),
  "react/jsx-dev-runtime": () => withDefault({ ...jsxRuntime, jsxDEV: jsxRuntime.jsx }),
  "react-dom": () => withDefault(ReactDOM, ReactDOM),
  "react-native": () => withDefault(reactNative, reactNative),
  "react-native-web": () => withDefault(reactNative, reactNative),
  "expo-router": () => lateModules["expo-router"],
  "expo-router/native-tabs": () => lateModules["expo-router/native-tabs"],
  "expo-router/unstable-native-tabs": () => lateModules["expo-router/unstable-native-tabs"],
  "expo-router/drawer": () => lateModules["expo-router/drawer"],
  "expo-router/js-top-tabs": () => lateModules["expo-router/js-top-tabs"],
  "expo-symbols": () => withDefault({ SymbolView: ui.SymbolView }),
  "expo-glass-effect": () => withDefault({ GlassView: ui.GlassView, GlassContainer: ui.GlassContainer, isLiquidGlassAvailable: () => config.platform === "ios", isGlassEffectAPIAvailable: () => config.platform === "ios" }),
  "expo-status-bar": () => withDefault({ StatusBar: ui.StatusBar, setStatusBarStyle: ui.setStatusBarStyle, setStatusBarHidden() {}, useVerticalBarEdgeIOS: () => "top" }),
  "react-native-safe-area-context": () => withDefault(ui.safeArea),
  "@expo/vector-icons": () => withDefault(ui.icons),
  "@expo/vector-icons/Ionicons": () => withDefault({}, ui.icons.Ionicons),
  "@expo/vector-icons/MaterialIcons": () => withDefault({}, ui.icons.MaterialIcons),
  "@expo/vector-icons/MaterialCommunityIcons": () => withDefault({}, ui.icons.MaterialCommunityIcons),
  "@expo/vector-icons/Feather": () => withDefault({}, ui.icons.Feather),
  "expo-linear-gradient": () => withDefault({ LinearGradient: ui.LinearGradient }),
  "expo-blur": () => withDefault({ BlurView: ui.BlurView, BlurTargetView: ui.BlurTargetView }),
  "expo-image": () => withDefault({ Image: ui.ExpoImage, ImageBackground: ui.ImageBackground, useImage: ui.useImage }, ui.ExpoImage),
  "expo-haptics": () => withDefault(native.Haptics),
  "expo-image-picker": () => withDefault(native.ImagePicker),
  "expo-location": () => withDefault(native.Location),
  "expo-local-authentication": () => withDefault(native.LocalAuthentication),
  "expo-notifications": () => withDefault(loadNotifications()),
  "expo-camera": () => withDefault(hardware.Camera),
  "expo-video": () => withDefault(hardware.Video),
  "react-native-maps": () => withDefault(hardware.Maps, hardware.Maps.default),
  "@maplibre/maplibre-react-native": () => withDefault(FreeMaps),
  "expo-clipboard": () => withDefault(native.Clipboard),
  "expo-sharing": () => withDefault(native.Sharing),
  "expo-linking": () => withDefault(native.Linking),
  "expo-constants": () => withDefault(native.Constants, native.Constants),
  "expo-font": () => withDefault(native.Font),
  "expo-splash-screen": () => withDefault(native.SplashScreen),
  "@react-native-async-storage/async-storage": () => {
    const s = native.makeAsyncStorage()
    return withDefault(s, s)
  },
  "lottie-react-native": () => withDefault({}, LottieView),
  "react-native-gesture-handler": () => withDefault(GestureHandler),
  "react-native-reanimated": () => withDefault(Reanimated, Reanimated.default),
  "react-native-worklets": () => withDefault(Worklets),
  "react-native-screens": () => withDefault({ enableScreens() {} }),
  // Real packages, not stand-ins: AI-written Zustand stores (persisted through
  // the AsyncStorage shim above) and, once a backend is connected, its client
  // library and React Query run unmodified in the preview, the same code an export ships.
  zustand: () => withDefault(Zustand, Zustand),
  "zustand/middleware": () => withDefault(ZustandMiddleware, ZustandMiddleware),
  "@tanstack/react-query": () => withDefault(ReactQuery, ReactQuery),
  axios: () => withDefault(Axios, Axios),
  "@supabase/supabase-js": () => withDefault(Supabase, Supabase),
  // Platform-owned project modules: the preview versions talk to the host.
  "@/theme": () => withDefault(theme, theme),
  "@/lib/backend": () => withDefault(backend, backend),
  // @/lib/api exists only once a backend is connected (written by the
  // backend-conversion step, backend/src/services/agent/backend-conversion.ts);
  // same redirect as @/lib/backend above, since its real content talks to a
  // real server the preview has no business calling directly.
  "@/lib/api": () => withDefault(api, api),
}

/** Packages generated code may import. Kept in sync with lib/app-project/rules.ts. */
export const AVAILABLE_PACKAGES = Object.keys(PACKAGES).filter((p) => !p.startsWith("@/") && !p.startsWith("react/"))

const PLATFORM_FILES: Record<string, string> = {
  "theme/index.tsx": "@/theme",
  "theme/index.ts": "@/theme",
  "lib/backend/index.ts": "@/lib/backend",
  "lib/backend/index.tsx": "@/lib/backend",
  "lib/api.ts": "@/lib/api",
  "lib/api.tsx": "@/lib/api",
}

const EXTENSIONS = ["", ".tsx", ".ts", ".jsx", ".js", ".json", "/index.tsx", "/index.ts", "/index.js"]

function normalize(path: string) {
  const out: string[] = []
  for (const part of path.split("/")) {
    if (!part || part === ".") continue
    if (part === "..") out.pop()
    else out.push(part)
  }
  return out.join("/")
}

export class PreviewModuleError extends Error {
  constructor(
    message: string,
    readonly file?: string
  ) {
    super(message)
  }
}

/** Resolves an import to a project file path, or null for a package. */
export function resolvePath(from: string, spec: string): string | null {
  let base: string | null = null
  if (spec.startsWith("@/")) base = spec.slice(2)
  else if (spec.startsWith("./") || spec.startsWith("../")) base = normalize(`${from.split("/").slice(0, -1).join("/")}/${spec}`)
  if (base === null) return null
  const files = moduleStore.get().modules
  for (const ext of EXTENSIONS) {
    const p = base + ext
    if (PLATFORM_FILES[p]) return PLATFORM_FILES[p]
    if (p in files) return p
  }
  return `missing:${base}`
}

type Mod = { exports: Record<string, unknown> }
let cache = new Map<string, Mod>()
let cacheVersion = -1

// Components exported by platform modules (kit/**): an element of one of
// these is marked data-kit, since its look comes from kit props, not styles.
const platformComponents = new WeakSet<object>()

/** How many children each element was written with, by its dataSet: one child that is a list and several children look the same in its props. */
export const slotCounts = new WeakMap<object, number>()

// Every element remembers where it was written, as data-eid="file:line:Type",
// so the inline editor can point from the screen back to the source.
function makeJsx(file: string) {
  return function __jsx(type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) {
    if (props && ("__source" in props || "__self" in props)) {
      const { __source, __self: _s, ...rest } = props as { __source?: { lineNumber?: number }; __self?: unknown }
      if (type !== React.Fragment && __source?.lineNumber && !("dataSet" in rest)) {
        const name = typeof type === "string" ? type : ((type as { displayName?: string; name?: string })?.displayName ?? (type as { name?: string })?.name ?? "El")
        const kit = typeof type === "function" && platformComponents.has(type)
        const dataSet = kit ? { eid: `${file}:${__source.lineNumber}:${name}`, kit: "1" } : { eid: `${file}:${__source.lineNumber}:${name}` }
        slotCounts.set(dataSet, children.length)
        ;(rest as Record<string | symbol, unknown>).dataSet = dataSet
        if (typeof type === "function" && (kit || hasSizeProp(name)) && isAppOwned(file)) type = live(type as React.ComponentType)
      }
      props = rest
    }
    return React.createElement(type as never, props, ...(children as React.ReactNode[]))
  }
}

// Expo gives app code process.env for its EXPO_PUBLIC_ values; the preview sets none, so code falls back to its defaults.
const PROCESS = { env: { NODE_ENV: "production" } }

export function requireModule(spec: string, from = ""): unknown {
  const { modules, version } = moduleStore.get()
  if (version !== cacheVersion) {
    cache = new Map()
    cacheVersion = version
  }
  if (spec in PACKAGES) return PACKAGES[spec]()
  // The app's fonts module requires each .ttf; the frame already has an @font-face per face
  // (components/workspace/app-runtime.tsx), so the asset only has to exist, not be loaded.
  if (spec.startsWith("@expo-google-fonts/") && spec.endsWith(".ttf")) return 0
  // An added npm package is a pre-bundled module the host put in the map (packageModuleKey).
  const resolved = spec.startsWith("@/") || spec.startsWith(".") ? resolvePath(from, spec) : packageModuleKey(spec) in modules ? packageModuleKey(spec) : null
  const key = resolved ?? spec
  if (key in PACKAGES) return PACKAGES[key]()
  if (resolved === null) {
    throw new PreviewModuleError(
      `"${spec}" isn't available in the preview. Use React Native core components or one of: ${AVAILABLE_PACKAGES.join(", ")}.`,
      from
    )
  }
  if (resolved.startsWith("missing:")) throw new PreviewModuleError(`Cannot find "${spec}" (imported from ${from || "the app"}).`, from)

  const hit = cache.get(resolved)
  if (hit) return hit.exports
  const code = modules[resolved]
  const mod: Mod = { exports: {} }
  cache.set(resolved, mod)
  if (resolved.endsWith(".json")) {
    mod.exports = JSON.parse(code)
    return mod.exports
  }
  try {
    // sourceURL names the file in stack traces, so a crash can be traced back to it.
    const fn = new Function("require", "module", "exports", "__jsx", "__frag", "React", "process", code + "\n//# sourceURL=project:///" + resolved)
    fn((s: string) => requireModule(s, resolved), mod, mod.exports, makeJsx(resolved), React.Fragment, React, PROCESS)
    if (isPlatformOwned(resolved)) for (const v of Object.values(mod.exports)) if (typeof v === "function") platformComponents.add(v)
  } catch (e) {
    cache.delete(resolved)
    if (e instanceof PreviewModuleError) throw e
    const msg = e instanceof Error ? e.message : String(e)
    throw new PreviewModuleError(`${resolved}: ${msg}`, resolved)
  }
  return mod.exports
}
