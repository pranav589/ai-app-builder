// Drops optional capability packages (and their app.json plugins) that
// nothing in the project actually imports. Every generated app's
// package.json/app.json starts from the same fixed template
// (lib/app-project/templates.ts packageJson/appJson), which lists every
// capability an app could ever need -- camera, location, biometrics,
// notifications, etc. Most apps use only a few of these, so left unpruned
// every export ships permissions and native modules it never calls.
//
// The animation module (@/animation) and its Lottie packages are optional the same way, but are
// decided by an import of the module rather than of the package, since the module itself imports them.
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
import { importsOf, isCodeFile, type ProjectFiles } from "./project"

/** Packages generated screens opt into individually, each tied to one capability. */
const OPTIONAL_PACKAGES: Record<string, { plugin?: string }> = {
  "expo-symbols": {},
  "expo-glass-effect": {},
  "expo-linear-gradient": {},
  "expo-blur": {},
  "expo-image": {},
  "expo-haptics": {},
  "expo-image-picker": { plugin: "expo-image-picker" },
  "expo-location": { plugin: "expo-location" },
  "expo-local-authentication": { plugin: "expo-local-authentication" },
  "expo-notifications": { plugin: "expo-notifications" },
  "expo-clipboard": {},
  "expo-sharing": {},
  // A font package is required only by the app's generated fonts module (fonts/index.ts), so only the chosen pairing's survive.
  "@expo-google-fonts/inter": {},
  "@expo-google-fonts/plus-jakarta-sans": {},
  "@expo-google-fonts/manrope": {},
  "@expo-google-fonts/fraunces": {},
  "@expo-google-fonts/space-grotesk": {},
  "@expo-google-fonts/nunito": {},
  "@expo-google-fonts/playfair-display": {},
  "@expo-google-fonts/oswald": {},
  // Added to the stored project only once a backend is connected (with its
  // client, agent/backend-conversion.ts), and not needed again once a
  // disconnect converts every screen back off them.
  axios: {},
  "@tanstack/react-query": {},
  "@supabase/supabase-js": {},
}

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

type PackageJsonShape = { dependencies?: Record<string, string>; [key: string]: unknown }

/** True when app code (not the animation module itself) imports "@/animation". */
function usesAnimation(files: ProjectFiles): boolean {
  return Object.entries(files).some(
    ([path, code]) => isCodeFile(path) && !path.startsWith("animation/") && importsOf(code).some((spec) => spec === ANIMATION_MODULE || spec.startsWith(ANIMATION_MODULE + "/"))
  )
}

function pruneDependencies(source: string, used: Set<string>, animation: boolean): string {
  let pkg: PackageJsonShape
  try {
    pkg = JSON.parse(source) as PackageJsonShape
  } catch {
    return source
  }
  if (!pkg.dependencies) return source
  const dependencies = { ...pkg.dependencies }
  for (const name of Object.keys(OPTIONAL_PACKAGES)) if (name in dependencies && !used.has(name)) delete dependencies[name]
  // The animation packages go the other way too: a project built before the module existed has none until a screen first uses it.
  for (const [name, version] of Object.entries(ANIMATION_PACKAGES)) {
    if (!animation) delete dependencies[name]
    else dependencies[name] ??= version
  }
  return JSON.stringify({ ...pkg, dependencies }, null, 2) + "\n"
}

type AppJsonShape = { expo?: { plugins?: unknown[]; [key: string]: unknown }; [key: string]: unknown }

function pruneAppJsonPlugins(source: string, used: Set<string>): string {
  let app: AppJsonShape
  try {
    app = JSON.parse(source) as AppJsonShape
  } catch {
    return source
  }
  if (!app.expo?.plugins) return source
  const pluginToPackage = new Map(Object.entries(OPTIONAL_PACKAGES).filter(([, v]) => v.plugin).map(([pkg, v]) => [v.plugin as string, pkg]))
  const plugins = app.expo.plugins.filter((p) => {
    const name = typeof p === "string" ? p : Array.isArray(p) ? p[0] : undefined
    const pkg = typeof name === "string" ? pluginToPackage.get(name) : undefined
    return !pkg || used.has(pkg)
  })
  if (plugins.length === app.expo.plugins.length) return source
  return JSON.stringify({ ...app, expo: { ...app.expo, plugins } }, null, 2) + "\n"
}

/**
 * Rewrites `files`' package.json and app.json to the optional packages and
 * plugins the project actually uses. `usage` defaults to `files` itself, but
 * callers that track screens separately from the rest of the project (the
 * builder's AppDoc splits them) pass the full merged project as `usage` while
 * `files` stays just the subset holding package.json/app.json.
 */
export function pruneProject(files: ProjectFiles, usage: ProjectFiles = files): ProjectFiles {
  const used = usedPackageRoots(usage)
  const animation = usesAnimation(usage)
  const out = { ...files }
  if (!animation) delete out[ANIMATION_PATH]
  if (out["package.json"]) out["package.json"] = pruneDependencies(out["package.json"], used, animation)
  if (out["app.json"]) out["app.json"] = pruneAppJsonPlugins(out["app.json"], used)
  return out
}
