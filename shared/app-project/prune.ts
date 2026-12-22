// Keeps package.json and app.json in step with what the project actually imports, in both directions.
// Every generated app's package.json/app.json starts from the same fixed template
// (lib/app-project/templates.ts), which lists every capability an app could ever
// need -- camera, location, biometrics, notifications, etc. Most apps use only a
// few of these, so left unpruned every export ships permissions and native modules
// it never calls. A later edit can start using one that was pruned earlier, so
// whatever is used and missing is put back.
//
// Platform modules that are optional (@/animation, @/notifications) are decided by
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
import { NOTIFICATIONS_MODULE, NOTIFICATIONS_PATH, PUSH_MODULE, PUSH_PATH } from "./notifications"
import { importsOf, isCodeFile, type ProjectFiles } from "./project"

/**
 * Packages generated screens opt into individually, each tied to one capability. `version` is what a new use adds.
 * `needsTendrilApp`: doesn't (fully) work in Expo Go, so a phone preview opens in the Tendril app, which has every
 * package and plugin here built in. Adding or updating a native one means a new Tendril app (services/device/tendril-app.ts).
 */
const OPTIONAL_PACKAGES: Record<string, { version?: string; plugin?: string; needsTendrilApp?: boolean }> = {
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
  "expo-audio": { version: "~58.0.12", plugin: "expo-audio", needsTendrilApp: true },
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
]

function packageRoot(spec: string): string {
  const parts = spec.split("/")
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]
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
    }
  }
  return out
}

/** Whether an Android phone must open the app in the Tendril app instead of Expo Go. */
export function needsTendrilApp(files: ProjectFiles): boolean {
  // Expo Go has expo-notifications, but on Android it can't receive a push.
  return usesModule(files, PUSH_MODULE) || [...usedPackageRoots(files)].some((name) => OPTIONAL_PACKAGES[name]?.needsTendrilApp)
}

type PackageJsonShape = { dependencies?: Record<string, string>; [key: string]: unknown }

/** True when app code (not the module itself) imports `module`. */
function usesModule(files: ProjectFiles, module: string): boolean {
  const own = module.slice("@/".length) + "/"
  return Object.entries(files).some(
    ([path, code]) => isCodeFile(path) && !path.startsWith(own) && importsOf(code).some((spec) => spec === module || spec.startsWith(module + "/"))
  )
}

function pruneDependencies(source: string, used: Set<string>): string {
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
 * `files` stays just the subset holding package.json/app.json.
 */
export function pruneProject(files: ProjectFiles, usage: ProjectFiles = files): ProjectFiles {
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
  if (out["package.json"]) out["package.json"] = pruneDependencies(out["package.json"], used)
  if (out["app.json"]) out["app.json"] = pruneAppJsonPlugins(out["app.json"], used)
  return out
}
