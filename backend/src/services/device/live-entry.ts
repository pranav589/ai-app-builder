// The code a device export adds to a generated app (export.ts writes these files; the web
// preview and the files the AI sees never contain them).
//
// Live preview (hot.ts) runs the development bundle, so code edits reach the phone by Fast
// Refresh over Metro's own /hot socket, keeping the app's state. The entry's socket only covers
// what Fast Refresh can't: an app config change (app.json, package.json) needs the manifest
// fetched again, which a development app can do itself with DevSettings.reload().
//
// A production bundle (served only when the live preview couldn't start) can't reload itself:
// DevSettings.reload() is empty there, ExpoUpdates.reload() restarts from the cached copy,
// fetchUpdateAsync() is refused in Expo Go (all tried on a real phone). So once a newer build lands
// it can only ask the person to reopen the project. A development app whose live preview made way for another project
// asks the same: reloading would fetch its bundle from a Metro that isn't there.

export const DEVICE_ENTRY = "device-entry.js"
export const DEVICE_ASSET_PLUGIN = "device-assets.js"
export const DEVICE_ERRORS = "device-errors.js"

// `extra.deviceLive` ({url, build}) comes from the manifest (manifest.ts). Without it (a Metro lane,
// or a manifest from before this existed) the entry is just the app's normal entry.
export const liveEntrySource = `import Constants from "expo-constants"
import { isRunningInExpoGo, registerRootComponent, requireOptionalNativeModule } from "expo"
import { createElement } from "react"
import { Alert, AppState, BackHandler, DevSettings, Dimensions, PixelRatio, Platform, Text, View } from "react-native"
import { initialWindowMetrics } from "react-native-safe-area-context"
// First, so the handlers are in place before the app's own code runs.
import "./${DEVICE_ERRORS}"

// Not Constants.executionEnvironment: Expo Go 58 says "bare", like the Tendril app.
const inExpoGo = isRunningInExpoGo()
const needed = Constants.expoConfig?.extra?.tendrilApp
const tooOld = !inExpoGo && Number(requireOptionalNativeModule("ExpoApplication")?.nativeBuildVersion ?? 0) < needed

// Required, not imported: an app whose native parts are missing here crashes as soon as its code loads.
if (needed && (inExpoGo || tooOld)) {
  const title = inExpoGo ? "This app needs the Tendril app" : "Update the Tendril app"
  const body = (inExpoGo ? "It uses features Expo Go doesn't have." : "This app uses features your Tendril app doesn't have yet.") + " Scan the QR code in your project with your phone's camera, then tap Get the Tendril app."
  registerRootComponent(() =>
    createElement(View, { style: { flex: 1, justifyContent: "center", padding: 32, gap: 12, backgroundColor: "#ffffff" } }, createElement(Text, { style: { fontSize: 22, fontWeight: "600", color: "#1c1c1c" } }, title), createElement(Text, { style: { fontSize: 16, lineHeight: 24, color: "#5f5e5b" } }, body))
  )
} else require("expo-router/entry")

// In the Tendril app the back button leaves a project for the home screen once the router has nowhere left to go back to:
// the router's own listener is registered later, so it is asked first. The home screen is where back exits.
const tendrilHost = requireOptionalNativeModule("TendrilHost")
if (tendrilHost && Constants.expoConfig?.extra?.deviceProject !== "tendril-shell") {
  BackHandler.addEventListener("hardwareBackPress", () => {
    tendrilHost.goHome()
    return true
  })
}

const live = Constants.expoConfig?.extra?.deviceLive
// The newest build this app contains or has already announced. Sent on every connect, so the server can answer with one
// that landed while the phone was away.
let have = live?.build ?? ""
let telling = false
let ws
let retry
let connectedBefore = false

function onBuild(msg) {
  if (msg.id === have) return
  have = msg.id
  // A development app gets edits by Fast Refresh, unless its project has no live preview any more.
  if ((__DEV__ && msg.live) || telling) return
  // One alert at a time, but again for the next build: a dismissed one must not silence later changes.
  telling = true
  const done = () => {
    telling = false
  }
  Alert.alert("Update ready", "Your latest changes are ready. Close this app and open it again from " + (inExpoGo ? "Expo Go" : "the Tendril app") + " to see them.", [{ text: "OK", onPress: done }], { cancelable: true, onDismiss: done })
}

// Tells the platform which phone this is, so the workspace can offer to preview as it.
function phoneInfo() {
  try {
    const { width, height } = Dimensions.get("window")
    const insets = initialWindowMetrics?.insets
    return { type: "device", platform: Platform.OS, width: Math.round(width), height: Math.round(height), insets: { top: Math.round(insets?.top ?? 0), bottom: Math.round(insets?.bottom ?? 0) }, fontScale: PixelRatio.getFontScale(), osVersion: String(Platform.Version), model: Constants.deviceName ?? null }
  } catch {
    return null
  }
}

function connect(attempt) {
  clearTimeout(retry)
  const query = "have=" + encodeURIComponent(have) + (connectedBefore ? "&again=1" : "")
  const socket = new WebSocket(live.url + (live.url.includes("?") ? "&" : "?") + query)
  ws = socket
  let opened = false
  socket.onopen = () => {
    opened = true
    connectedBefore = true
    const info = phoneInfo()
    if (info) socket.send(JSON.stringify(info))
  }
  socket.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data)
      if (__DEV__ && msg.type === "reload") DevSettings.reload()
      if (msg.type === "build") onBuild(msg)
    } catch {}
  }
  // Backgrounding the app or a Wi-Fi blip drops the socket.
  socket.onclose = () => {
    if (socket === ws) retry = setTimeout(() => connect(opened ? 0 : Math.min(attempt + 1, 6)), 400 * 2 ** attempt)
  }
}

if (live) {
  connect(0)
  // A socket that died in the background can still look open here, so coming back always starts a new one.
  let away = false
  AppState.addEventListener("change", (state) => {
    if (state === "background") away = true
    if (state !== "active" || !away) return
    away = false
    const old = ws
    connect(0)
    old.close()
  })
}
`

// Reports the app's uncaught errors to the platform (POST /api/device/:projectId/errors, `extra.deviceErrors` from the
// manifest) so the workspace can list them. Only the phone preview has this file: store builds, ZIP and GitHub exports
// and the files the AI sees never do. It must never make things worse, so everything is guarded, each distinct error
// is sent once, at most 20 a session, and the previous handlers still run (the red screen still shows).
// Each report says which phone it came from (window size, text size, system version), so "only on a small phone" shows.
// A promise rejection nobody handled is caught through the warning React Native's own tracker prints: turning on
// Hermes' tracker ourselves would replace React Native's.
export const errorReporterSource = `import Constants from "expo-constants"
import { Dimensions, PixelRatio, Platform } from "react-native"

const url = Constants.expoConfig?.extra?.deviceErrors?.url
const seen = new Set()
let sent = 0

function deviceInfo() {
  try {
    const { width, height } = Dimensions.get("window")
    return { width: Math.round(width), height: Math.round(height), fontScale: PixelRatio.getFontScale(), osVersion: String(Platform.Version), model: Constants.deviceName ?? null }
  } catch {
    return null
  }
}

function report(error, fatal, source) {
  try {
    if (!url || sent >= 20) return
    const message = String(error?.message ?? error ?? "").slice(0, 500)
    if (!message) return
    const stack = typeof error?.stack === "string" ? error.stack.slice(0, 4000) : undefined
    const key = message + "|" + (stack ? stack.split("\\n")[1] ?? "" : "")
    if (seen.has(key)) return
    seen.add(key)
    sent++
    fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, stack, fatal, source, platform: Platform.OS, device: deviceInfo() }) }).catch(() => {})
  } catch {}
}

const previous = globalThis.ErrorUtils?.getGlobalHandler?.()
globalThis.ErrorUtils?.setGlobalHandler?.((error, isFatal) => {
  report(error, !!isFatal, "global")
  previous?.(error, isFatal)
})

// React hands an error that a boundary caught (a screen that threw while rendering) to console.error.
const logError = console.error
console.error = (...args) => {
  const error = args.find((a) => a instanceof Error)
  if (error) report(error, false, "react")
  logError.apply(console, args)
}

const PROMISE_WARNING = /^Possible Unhandled Promise Rejection \\(id: \\d+\\):\\n?/i
const logWarn = console.warn
console.warn = (...args) => {
  if (typeof args[0] === "string" && PROMISE_WARNING.test(args[0])) {
    const body = args[0].replace(PROMISE_WARNING, "")
    report({ message: body.split("\\n")[0], stack: body }, false, "promise")
  }
  logWarn.apply(console, args)
}
`

// A Metro asset-data plugin (metroConfigForDevice in shared/app-project/scaffold.ts loads it). In
// development the phone builds asset URLs from the bundle's origin root, which on this server
// isn't the project's Metro; an absolute location is used as-is (expo-asset's selectAssetSource).
export const assetPluginSource = `module.exports = (asset) => {
  const base = process.env.DEVICE_ASSET_BASE
  if (base && asset.httpServerLocation.startsWith("/")) asset.httpServerLocation = base + asset.httpServerLocation
  return asset
}
`
