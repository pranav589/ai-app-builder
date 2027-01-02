// Code the phone runs around a generated app (the web preview and the files the AI sees never contain it): the Tendril
// app's checks, which the phone runtime's entry (runtime/entry.ts) uses too, the error reporter both import first, and the
// entry of a stored export (export.ts: the Tendril app's home screen, and the parity tooling).

export const DEVICE_ENTRY = "device-entry.js"
export const DEVICE_ERRORS = "device-errors.js"

/**
 * The Tendril app's side of an app, for both entries. `wrongApp` is set when the app needs the Tendril app (extra.tendrilApp
 * from the manifest) and this is Expo Go or a Tendril app too old for it; `WrongApp` is then what to show instead, since the
 * app's own code would crash on the native parts it misses. In the Tendril app the back button leaves an app for the home
 * screen once the router has nowhere left to go back to: the router's own listener is registered later, so it is asked
 * first, and the home screen is where back exits. Expects Constants, isRunningInExpoGo, requireOptionalNativeModule,
 * createElement, BackHandler, Text and View imported.
 */
export const tendrilAppSource = `// Not Constants.executionEnvironment: Expo Go 58 says "bare", like the Tendril app.
const inExpoGo = isRunningInExpoGo()
const neededApp = Constants.expoConfig?.extra?.tendrilApp
const tooOld = !inExpoGo && Number(requireOptionalNativeModule("ExpoApplication")?.nativeBuildVersion ?? 0) < neededApp
const wrongApp = Boolean(neededApp && (inExpoGo || tooOld))

function WrongApp() {
  const title = inExpoGo ? "This app needs the Tendril app" : "Update the Tendril app"
  const body = (inExpoGo ? "It uses features Expo Go doesn't have." : "This app uses features your Tendril app doesn't have yet.") + " Scan the QR code in your project with your phone's camera, then tap Get the Tendril app."
  return createElement(View, { style: { flex: 1, justifyContent: "center", padding: 32, gap: 12, backgroundColor: "#ffffff" } }, createElement(Text, { style: { fontSize: 22, fontWeight: "600", color: "#1c1c1c" } }, title), createElement(Text, { style: { fontSize: 16, lineHeight: 24, color: "#5f5e5b" } }, body))
}

const tendrilHost = requireOptionalNativeModule("TendrilHost")
if (tendrilHost && Constants.expoConfig?.extra?.deviceProject !== "tendril-shell") {
  BackHandler.addEventListener("hardwareBackPress", () => {
    tendrilHost.goHome()
    return true
  })
}
`

// A stored export's entry: the error reporter, then the app's own router entry (required, not imported, so it never loads
// in the wrong app).
export const deviceEntrySource = `import Constants from "expo-constants"
import { isRunningInExpoGo, registerRootComponent, requireOptionalNativeModule } from "expo"
import { createElement } from "react"
import { BackHandler, Text, View } from "react-native"
// First, so the handlers are in place before the app's own code runs.
import "./${DEVICE_ERRORS}"

${tendrilAppSource}
if (wrongApp) registerRootComponent(WrongApp)
else require("expo-router/entry")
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
// react-native-maps says this once on every screen with a map, where nothing is wrong; the banner React Native shows for
// it lies over the app's bottom buttons and takes their taps.
const MAPS_NOISE = "AnimatedRegion could not obtain"
console.error = (...args) => {
  if (typeof args[0] === "string" && args[0].startsWith(MAPS_NOISE)) return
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
