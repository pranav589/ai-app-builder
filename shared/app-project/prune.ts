// Keeps package.json and app.json in step with what the project actually imports, in both directions.
// Every generated app's package.json/app.json starts from the same fixed template
// (lib/app-project/templates.ts), which lists every capability an app could ever
// need -- camera, location, biometrics, notifications, etc. Most apps use only a
// few of these, so left unpruned every export ships permissions and native modules
// it never calls. A later edit can start using one that was pruned earlier, so
// whatever is used and missing is put back.
//
// Platform modules that are optional (@/animation, @/notifications, @/map) are decided by
// an import of the module rather than of its packages, since the module itself
// imports them: an unused module's file is dropped along with its packages.
//
// Scoped to the packages that are purely opt-in from AI-written screen code.
// The rest of the template (reanimated, worklets, gesture-handler,
// vector-icons, safe-area-context, async-storage, zustand) back the platform
// modules every app always has (@/kit, @/motion, @/theme) or the state every
// app keeps somewhere (zustand/async-storage) -- @/kit's Button and Card use
// @/motion's PressableScale unconditionally, so any app using @/kit
// (effectively all of them) needs @/motion's own deps too. Pruning those
// based on "is it imported" would never fire for a real app and risks a
// false negative that breaks the build, so they're left alone.

import { ANIMATION_MODULE, ANIMATION_PACKAGES, ANIMATION_PATH } from "@app/shared/animation/catalog"
import { LIVE_FEED_MODULE, LIVE_FEED_PATH } from "./live-feed"
import { APPLE_MAPS_PACKAGE, MAP_MODULE, MAP_PATH, MAPLIBRE_PACKAGE } from "./map"
import { NOTIFICATIONS_MODULE, NOTIFICATIONS_PATH, PUSH_MODULE, PUSH_PATH } from "./notifications"
import { ALLOWED_PACKAGES, importsOf, isCodeFile, packageRoot, type ProjectFiles } from "./project"
import { CATALOG_SINCE, EXPO_GO_PACKAGES, type ReleasedPackages } from "./native-catalog"

/**
 * Packages generated screens opt into individually, each tied to one capability. `version` is what a new use adds.
 * `tendrilApp`: doesn't (fully) work in Expo Go, so a phone preview opens in the Tendril app, from this version on, which
 * has every package and plugin here built in. Adding or updating a native one means a new Tendril app (services/device/tendril-app.ts).
 */
const OPTIONAL_PACKAGES: Record<string, { version?: string; plugin?: string; tendrilApp?: number }> = {
  // Versions from Expo SDK 58's bundledNativeModules.json.
  "expo-symbols": { version: "~58.0.5" },
  "expo-glass-effect": { version: "~58.0.5" },
  "expo-linear-gradient": { version: "~58.0.4" },
  "expo-blur": { version: "~58.0.6" },
  "expo-image": { version: "~58.0.18" },
  "expo-haptics": { version: "~58.0.8" },
  "expo-image-picker": { version: "~58.0.10", plugin: "expo-image-picker" },
  "expo-location": { version: "~58.0.22", plugin: "expo-location" },
  "expo-local-authentication": { version: "~58.0.3", plugin: "expo-local-authentication" },
  "expo-notifications": { version: "~58.1.9", plugin: "expo-notifications" },
  // Playing on in the background needs a service Expo Go doesn't have.
  "expo-audio": { version: "~58.0.12", plugin: "expo-audio", tendrilApp: 1 },
  "expo-camera": { version: "~58.0.14", plugin: "expo-camera" },
  "expo-video": { version: "~58.0.14", plugin: "expo-video" },
  // The two behind @/map (map.ts).
  [APPLE_MAPS_PACKAGE]: { version: "1.29.11" },
  [MAPLIBRE_PACKAGE]: { version: "11.5.3", plugin: MAPLIBRE_PACKAGE, tendrilApp: 6 },
  // Top tabs (expo-router/js-top-tabs) swipe with these; usedPackageRoots infers them from that import.
  "react-native-tab-view": { version: "4.3.6" },
  "react-native-pager-view": { version: EXPO_GO_PACKAGES["react-native-pager-view"] },
  "expo-clipboard": { version: "~58.0.4" },
  "expo-sharing": { version: "~58.0.23" },
  // A font package is required only by the app's generated fonts module (fonts/index.ts), so only the chosen pairing's survive.
  "@expo-google-fonts/inter": { version: "^0.4.2" },
  "@expo-google-fonts/plus-jakarta-sans": { version: "^0.4.2" },
  "@expo-google-fonts/manrope": { version: "^0.4.3" },
  "@expo-google-fonts/fraunces": { version: "^0.4.1" },
  "@expo-google-fonts/space-grotesk": { version: "^0.4.1" },
  "@expo-google-fonts/nunito": { version: "^0.4.2" },
  "@expo-google-fonts/playfair-display": { version: "^0.4.2" },
  "@expo-google-fonts/oswald": { version: "^0.4.2" },
  "lottie-react-native": { version: ANIMATION_PACKAGES["lottie-react-native"] },
  "@lottiefiles/dotlottie-react": { version: ANIMATION_PACKAGES["@lottiefiles/dotlottie-react"] },
  // Added to the stored project only once a backend is connected (with its
  // client, agent/backend-conversion.ts), and not needed again once a
  // disconnect converts every screen back off them. No version: only dropped here.
  axios: {},
  "@tanstack/react-query": {},
  "@supabase/supabase-js": {},
}

/** The optional packages a new project's package.json starts with. */
export const OPTIONAL_PACKAGE_VERSIONS: Record<string, string> = Object.fromEntries(
  Object.entries(OPTIONAL_PACKAGES).flatMap(([name, { version }]) => (version ? [[name, version]] : []))
)

/** The build plugins of every optional package. */
export const OPTIONAL_PLUGINS = Object.values(OPTIONAL_PACKAGES).flatMap(({ plugin }) => (plugin ? [plugin] : []))

/** Platform modules that ship only when app code imports them. */
const OPTIONAL_MODULES = [
  { module: ANIMATION_MODULE, path: ANIMATION_PATH, packages: Object.keys(ANIMATION_PACKAGES) },
  { module: NOTIFICATIONS_MODULE, path: NOTIFICATIONS_PATH, packages: ["expo-notifications"] },
  { module: PUSH_MODULE, path: PUSH_PATH, packages: ["expo-notifications"] },
  { module: LIVE_FEED_MODULE, path: LIVE_FEED_PATH, packages: [] },
  { module: MAP_MODULE, path: MAP_PATH, packages: [APPLE_MAPS_PACKAGE, MAPLIBRE_PACKAGE] },
]

/** Native packages every preview app has whatever a project adds: the platform itself. */
const PLATFORM_PACKAGES = ["expo", "expo-modules-core", "react-native"]

/** Where an added package's native code runs: nowhere needed ("js"), Expo Go's own copy ("expo-go"), a Tendril app built for it ("tendril"), or only a store build ("store"). */
export type PackageRuntime = "js" | "expo-go" | "tendril" | "store"

/**
 * `nativePackages`: every package with native code in what installing `name` brought in (itself and its dependencies).
 * What every preview app has (the platform, the built-in packages, Expo Go's catalog) doesn't count against it.
 * A package of the catalog itself runs for real: the phone's Metro finds it in the shared install, which holds the catalog
 * and nothing else. Any other package with no native code of its own is bundled with those packages left outside.
 */
export function runtimeOf(name: string, nativePackages: string[], released: ReleasedPackages = {}): PackageRuntime {
  if (!nativePackages.length) return "js"
  const covered = (n: string) => n in EXPO_GO_PACKAGES || n in released || ALLOWED_PACKAGES.includes(n) || n in OPTIONAL_PACKAGES || PLATFORM_PACKAGES.includes(n)
  if (!nativePackages.every(covered)) return "store"
  if (!nativePackages.includes(name)) return "js"
  if (name in EXPO_GO_PACKAGES) return "expo-go"
  return name in released ? "tendril" : "store"
}

/**
 * Every import of an added package (beyond ALLOWED_PACKAGES and the optional ones an app gets built in) in `files`, with the version its package.json pins. The
 * stored package.json is the one source both the browser and the server read, so a package added mid-session needs no
 * extra message to reach the preview. `packages` (the app document's) comes first: a change being checked imports a package
 * before saving it has rewritten package.json.
 */
export function addedImports(files: ProjectFiles, packages: Record<string, string> = {}): { spec: string; name: string; version: string }[] {
  let dependencies: Record<string, string> = {}
  try {
    dependencies = (JSON.parse(files["package.json"] ?? "{}") as { dependencies?: Record<string, string> }).dependencies ?? {}
  } catch {
    // An unreadable package.json leaves only the document's packages.
  }
  const found = new Map<string, { spec: string; name: string; version: string }>()
  for (const [path, code] of Object.entries(files)) {
    if (!isCodeFile(path)) continue
    for (const spec of importsOf(code)) {
      if (spec.startsWith(".") || spec.startsWith("@/") || ALLOWED_PACKAGES.includes(spec)) continue
      const name = packageRoot(spec)
      if (name in OPTIONAL_PACKAGES) continue
      const version = packages[name] ?? dependencies[name]
      if (version) found.set(spec, { spec, name, version })
    }
  }
  // A catalog package an added package needs (react-native-svg for a QR code library) is loaded though no app file imports it.
  for (const [name, version] of Object.entries({ ...dependencies, ...packages })) {
    if (name in EXPO_GO_PACKAGES && ![...found.values()].some((f) => f.name === name)) found.set(name, { spec: name, name, version })
  }
  return [...found.values()]
}

/** Every bare package name (not a relative or "@/" project import) imported anywhere in `files`. */
export function usedPackageRoots(files: ProjectFiles): Set<string> {
  const out = new Set<string>()
  for (const [path, code] of Object.entries(files)) {
    if (!isCodeFile(path) || !code) continue
    for (const spec of importsOf(code)) {
      if (spec.startsWith(".") || spec.startsWith("@/")) continue
      out.add(packageRoot(spec))
      // The tab layout's NativeTabs.Trigger.Icon "md" prop (agent/prompts.ts)
      // needs expo-symbols installed natively on Android even though no file
      // ever writes `import ... from "expo-symbols"` -- it's pulled in by
      // expo-router/native-tabs itself, so usage has to be inferred here or
      // every tabbed app ships broken on Android once pruned.
      if (spec === "expo-router/native-tabs") out.add("expo-symbols")
      // The same for the top tabs, which load react-native-tab-view (and it the native pager) by a require of their own.
      if (spec === "expo-router/js-top-tabs") for (const name of ["react-native-tab-view", "react-native-pager-view"]) out.add(name)
    }
  }
  return out
}

/** The oldest Tendril app with the built-in packages an Android phone needs for the app; 0 when Expo Go has them all. */
function builtInNeeded(files: ProjectFiles): number {
  // A stored project can still hold the map module after its last map went.
  const own = usesModule(files, MAP_MODULE) ? files : { ...files, [MAP_PATH]: "" }
  // Expo Go has expo-notifications, but on Android it can't receive a push.
  return Math.max(usesModule(files, PUSH_MODULE) ? 1 : 0, ...[...usedPackageRoots(own)].map((name) => OPTIONAL_PACKAGES[name]?.tendrilApp ?? 0))
}

/** Whether an Android phone must open the app in the Tendril app instead of Expo Go. */
export const needsTendrilApp = (files: ProjectFiles): boolean => builtInNeeded(files) > 0

/** The oldest Tendril app that can run the project, or 0 when it opens in Expo Go. */
export function tendrilAppNeeded(files: ProjectFiles, packages: Record<string, string> = {}, released: ReleasedPackages = {}): number {
  const imports = addedImports(files, packages)
  // Expo Go never has a released package, so using one needs the app that was built for it even when nothing else does.
  const releasedSince = Math.max(0, ...imports.map(({ name }) => released[name]?.since ?? 0))
  const builtIn = builtInNeeded(files)
  if (!builtIn) return releasedSince
  // addedImports leaves out what every Tendril app has, so a catalog package that remains needs the newer one.
  return Math.max(releasedSince, builtIn, imports.some(({ name }) => name in EXPO_GO_PACKAGES) ? CATALOG_SINCE : 0)
}

type PackageJsonShape = { dependencies?: Record<string, string>; [key: string]: unknown }

/** True when app code (not the module itself) imports `module`. */
function usesModule(files: ProjectFiles, module: string): boolean {
  const own = module.slice("@/".length) + "/"
  return Object.entries(files).some(
    ([path, code]) => isCodeFile(path) && !path.startsWith(own) && importsOf(code).some((spec) => spec === module || spec.startsWith(module + "/"))
  )
}

function pruneDependencies(source: string, used: Set<string>, added: Record<string, string>): string {
  let pkg: PackageJsonShape
  try {
    pkg = JSON.parse(source) as PackageJsonShape
  } catch {
    return source
  }
  if (!pkg.dependencies) return source
  const dependencies = { ...pkg.dependencies }
  for (const [name, { version }] of Object.entries(OPTIONAL_PACKAGES)) {
    if (!used.has(name)) delete dependencies[name]
    else if (version) dependencies[name] ??= version
  }
  // The project's own added packages (AppDoc.packages): the same rule, with the version recorded when it was added.
  for (const [name, version] of Object.entries(added)) {
    // A catalog package stays: an added package may need it without any app file importing it.
    if (used.has(name) || name in EXPO_GO_PACKAGES) dependencies[name] ??= version
    else delete dependencies[name]
  }
  return JSON.stringify({ ...pkg, dependencies }, null, 2) + "\n"
}

type AppJsonShape = { expo?: { plugins?: unknown[]; [key: string]: unknown }; [key: string]: unknown }

const pluginName = (p: unknown) => (typeof p === "string" ? p : Array.isArray(p) && typeof p[0] === "string" ? p[0] : undefined)

function pruneAppJsonPlugins(source: string, used: Set<string>): string {
  let app: AppJsonShape
  try {
    app = JSON.parse(source) as AppJsonShape
  } catch {
    return source
  }
  if (!app.expo?.plugins) return source
  const pluginToPackage = new Map(Object.entries(OPTIONAL_PACKAGES).flatMap(([pkg, { plugin }]) => (plugin ? [[plugin, pkg]] : [])))
  // A kept entry stays as it was, so options set on it ([name, options]) survive.
  const plugins = app.expo.plugins.filter((p) => {
    const pkg = pluginToPackage.get(pluginName(p) ?? "")
    return !pkg || used.has(pkg)
  })
  const present = new Set(plugins.map(pluginName))
  const missing = [...pluginToPackage].filter(([plugin, pkg]) => used.has(pkg) && !present.has(plugin)).map(([plugin]) => plugin)
  if (!missing.length && plugins.length === app.expo.plugins.length) return source
  return JSON.stringify({ ...app, expo: { ...app.expo, plugins: [...plugins, ...missing] } }, null, 2) + "\n"
}

/**
 * Rewrites `files`' package.json and app.json to the optional packages and
 * plugins the project actually uses. `usage` defaults to `files` itself, but
 * callers that track screens separately from the rest of the project (the
 * builder's AppDoc splits them) pass the full merged project as `usage` while
 * `files` stays just the subset holding package.json/app.json. `added` is the
 * project's own added packages (AppDoc.packages), kept only while something imports them (the catalog's stay).
 */
export function pruneProject(files: ProjectFiles, usage: ProjectFiles = files, added: Record<string, string> = {}): ProjectFiles {
  const out = { ...files }
  const imported = { ...usage }
  const modulePackages: string[] = []
  for (const m of OPTIONAL_MODULES) {
    if (usesModule(usage, m.module)) modulePackages.push(...m.packages)
    else {
      // Gone before imports are collected, or the module's own would keep its packages.
      delete out[m.path]
      delete imported[m.path]
    }
  }
  const used = usedPackageRoots(imported)
  for (const name of modulePackages) used.add(name)
  if (out["package.json"]) out["package.json"] = pruneDependencies(out["package.json"], used, added)
  if (out["app.json"]) out["app.json"] = pruneAppJsonPlugins(out["app.json"], used)
  return out
}
