// The phone runtime's entry: one prebuilt bundle (build.ts) that every project runs, in Expo Go or the Tendril app. It
// holds React Native, Expo and every package an app may import, and runs the project's own code from the module map the
// server compiles file by file (modules.ts). Edits arrive on the phone's socket as just the changed modules, which are run
// again and swapped in by React Refresh, so the app keeps its state. A module is a CommonJS function of
// (require, module, exports, global, $RefreshReg$, $RefreshSig$), the same arguments Metro gives it.
//
// The code a phone runs is a revision (live.ts). The phone says which one it has whenever its socket opens, so one that
// missed edits while it was away is brought up to date, or reloaded when that can't be done in place.

import { DEVICE_ERRORS, tendrilAppSource } from "../live-entry"

export const RUNTIME_ENTRY = "runtime-entry.js"

/** File types a module may `require` from a package that are served as files (`{ uri }`) rather than run. */
export const PACKAGE_ASSET_TYPES = ["ttf", "otf", "png", "jpg", "jpeg", "gif", "webp"]

/** `packages`: every import specifier the runtime can satisfy. Each is required on first use, not at startup. */
export function runtimeEntrySource(packages: string[]): string {
  const table = packages.map((p) => `  ${JSON.stringify(p)}: () => require(${JSON.stringify(p)}),`).join("\n")
  return `import Constants from "expo-constants"
import { isRunningInExpoGo, registerRootComponent, requireOptionalNativeModule } from "expo"
import { ExpoRoot } from "expo-router"
import { createElement, useEffect, useState } from "react"
import { AppState, BackHandler, DevSettings, Dimensions, PixelRatio, Platform, Text, View } from "react-native"
import { initialWindowMetrics } from "react-native-safe-area-context"
// First, so the handlers are in place before the app's own code runs.
import "./${DEVICE_ERRORS}"

const PACKAGES = {
${table}
}
const ASSET_TYPES = ${JSON.stringify(PACKAGE_ASSET_TYPES)}
const PACKAGE_DIR = "_packages/"

const runtime = Constants.expoConfig?.extra?.deviceRuntime
const Refresh = global.__ReactRefresh
const fromPackages = {}
const fromPackage = (spec) => (fromPackages[spec] ??= PACKAGES[spec]())

const CODE = [".tsx", ".ts", ".jsx", ".js"]
const SUFFIXES = ["", ".json", ...CODE.flatMap((e) => ["." + Platform.OS + e, ".native" + e, e]), ...CODE.map((e) => "/index" + e)]

// A module whose exports are all components is swapped in place by React Refresh, keeping its state; an edit to any
// other module also runs the modules that import it again, up to the nearest such one.
const isBoundary = (exports) => {
  const keys = Object.keys(exports).filter((k) => k !== "__esModule")
  return keys.length > 0 && keys.every((k) => Refresh.isLikelyComponentType(exports[k]))
}

function makeLoader(sources) {
  const cache = {}
  const importers = {}
  const find = (p) => SUFFIXES.map((s) => p + s).find((c) => c in sources)
  const join = (from, spec) => {
    const parts = from.split("/").slice(0, -1)
    for (const s of spec.split("/")) {
      if (s === "..") parts.pop()
      else if (s !== ".") parts.push(s)
    }
    return parts.join("/")
  }
  const load = (path) => {
    if (cache[path]) return cache[path].exports
    const module = { exports: {} }
    cache[path] = module
    try {
      new Function("require", "module", "exports", "global", "$RefreshReg$", "$RefreshSig$", sources[path])(
        (spec) => req(path, spec),
        module,
        module.exports,
        global,
        (type, id) => Refresh.register(type, path + " " + id),
        Refresh.createSignatureFunctionForTransform
      )
    } catch (e) {
      delete cache[path]
      throw e
    }
    for (const k of Object.keys(module.exports)) if (Refresh.isLikelyComponentType(module.exports[k])) Refresh.register(module.exports[k], path + " %exports% " + k)
    return module.exports
  }
  const req = (from, spec) => {
    const local = spec.startsWith("@/") ? find(spec.slice(2)) : spec.startsWith(".") ? find(join(from, spec)) : undefined
    if (local) {
      ;(importers[local] ??= new Set()).add(from)
      return load(local)
    }
    // An added npm package, bundled by the server. Its guarded loader asks for the real package under the same name.
    const bundled = PACKAGE_DIR + spec + ".js"
    if (!spec.startsWith(".") && bundled in sources && bundled !== from) return load(bundled)
    if (spec in PACKAGES) return fromPackage(spec)
    if (!spec.startsWith(".") && !spec.startsWith("@/") && ASSET_TYPES.some((t) => spec.endsWith("." + t))) return { uri: runtime.assets + encodeURIComponent(spec) }
    throw new Error("Module not found: " + spec + " (imported by " + from + ")")
  }
  const update = ({ changed = {}, removed = [] }) => {
    for (const path of removed) delete sources[path]
    Object.assign(sources, changed)
    const stale = new Set()
    const walk = (path) => {
      if (stale.has(path)) return
      stale.add(path)
      if (cache[path] && isBoundary(cache[path].exports)) return
      for (const parent of importers[path] ?? []) walk(parent)
    }
    for (const path of [...Object.keys(changed), ...removed]) walk(path)
    for (const path of stale) delete cache[path]
    for (const path of stale) if (path in sources) load(path)
    Refresh.performReactRefresh()
  }
  const routes = Object.keys(sources).filter((p) => p.startsWith("app/") && CODE.some((e) => p.endsWith(e)))
  const context = Object.assign((key) => load("app/" + key.slice(2)), { keys: () => routes.map((p) => "./" + p.slice(4)), resolve: (key) => key, id: "./app" })
  return { context, update }
}

let loader
// The revision of the project's code this phone runs; null until it has loaded.
let revision = null

function onModules(msg) {
  revision = msg.rev
  try {
    loader.update(msg)
  } catch (e) {
    // Reported by the error handler (device-errors.js); the next edit runs the module again.
    console.error(e)
  }
}

function App() {
  const [state, setState] = useState({ phase: "loading" })
  useEffect(() => {
    fetch(runtime.modules)
      .then((r) => {
        if (!r.ok) throw new Error("The app's code couldn't be loaded (" + r.status + ").")
        return r.json()
      })
      .then(({ rev, modules }) => {
        loader = makeLoader(modules)
        revision = rev
        tellRevision()
        setState({ phase: "ready", context: loader.context })
      })
      .catch((e) => setState({ phase: "error", message: String(e?.message ?? e) }))
  }, [])
  if (state.phase === "ready") return createElement(ExpoRoot, { context: state.context })
  return createElement(
    View,
    { style: { flex: 1, justifyContent: "center", padding: 32, backgroundColor: "#ffffff" } },
    createElement(Text, { style: { fontSize: 16, lineHeight: 24, color: "#5f5e5b" } }, state.phase === "error" ? state.message : "Loading your app...")
  )
}

${tendrilAppSource}
registerRootComponent(wrongApp ? WrongApp : App)

// The socket edits arrive on (phones.ts). It also tells the platform which phone this is, so the workspace can offer to
// preview as it.
const live = Constants.expoConfig?.extra?.deviceLive
let ws
let retry

function phoneInfo() {
  try {
    const { width, height } = Dimensions.get("window")
    const insets = initialWindowMetrics?.insets
    return { type: "device", platform: Platform.OS, width: Math.round(width), height: Math.round(height), insets: { top: Math.round(insets?.top ?? 0), bottom: Math.round(insets?.bottom ?? 0) }, fontScale: PixelRatio.getFontScale(), osVersion: String(Platform.Version), model: Constants.deviceName ?? null }
  } catch {
    return null
  }
}

function tellRevision() {
  if (revision && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "have", rev: revision }))
}

function connect(attempt) {
  clearTimeout(retry)
  const socket = new WebSocket(live.url)
  ws = socket
  let opened = false
  socket.onopen = () => {
    opened = true
    const info = phoneInfo()
    if (info) socket.send(JSON.stringify(info))
    tellRevision()
  }
  socket.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data)
      if (msg.type === "modules" && loader) onModules(msg)
      if (msg.type === "reload") DevSettings.reload()
    } catch {}
  }
  // Backgrounding the app or a Wi-Fi blip drops the socket.
  socket.onclose = () => {
    if (socket === ws) retry = setTimeout(() => connect(opened ? 0 : Math.min(attempt + 1, 6)), 400 * 2 ** attempt)
  }
}

if (live && !wrongApp) {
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
}`
}
