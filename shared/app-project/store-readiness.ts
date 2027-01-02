// What a store build needs from the creator, and the checks shown before building. Pure: shared by the backend
// (validation, applying settings to app.json) and the publish dialog (the checklist).

import { resolveAccess } from "../app-runtime/access"
import type { DataCollection } from "../app-runtime/data-model-types"

/**
 * iOS shows these texts when the app asks for a permission; without one, the plugin's generic default ships, and
 * Apple tends to reject vague purpose strings. Each maps to the config-plugin option that sets it (Expo docs:
 * expo-location, expo-image-picker, expo-local-authentication; option names checked for the current SDK docs).
 */
export const STORE_PERMISSIONS = [
  { id: "location", plugin: "expo-location", option: "locationWhenInUsePermission", label: "Location", hint: "Show cafés near you on the map." },
  { id: "photos", plugin: "expo-image-picker", option: "photosPermission", label: "Photo library", hint: "Pick a photo for your profile." },
  { id: "camera", plugin: "expo-image-picker", option: "cameraPermission", label: "Camera", hint: "Take a photo of your receipt." },
  { id: "faceId", plugin: "expo-local-authentication", option: "faceIDPermission", label: "Face ID", hint: "Unlock your journal with Face ID." },
] as const

export type StorePermission = (typeof STORE_PERMISSIONS)[number]
export type StorePermissionId = StorePermission["id"]

export const PERMISSION_TEXT_MAX = 300
export const ICON_SIZE = 1024
/** The path the icon and splash take in an export; app.json points at these. */
export const STORE_ICON_PATH = "assets/store/icon.png"
export const STORE_SPLASH_PATH = "assets/store/splash.png"

/** The plugin names in an app.json (an entry is a name, or [name, options]). */
export function appJsonPlugins(appJsonText: string): string[] {
  try {
    const plugins = (JSON.parse(appJsonText) as { expo?: { plugins?: unknown[] } }).expo?.plugins ?? []
    return plugins.flatMap((p) => (typeof p === "string" ? [p] : Array.isArray(p) && typeof p[0] === "string" ? [p[0]] : []))
  } catch {
    return []
  }
}

/** The permissions this app asks for: unused permission plugins are pruned from app.json at commit time. */
export function permissionsNeeded(plugins: string[]): StorePermission[] {
  return STORE_PERMISSIONS.filter((p) => plugins.includes(p.plugin))
}

export type PngInfo = { width: number; height: number; hasAlpha: boolean }

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** Width, height and whether the colour type has an alpha channel, from a PNG's IHDR; null when it isn't a PNG. */
export function readPngInfo(bytes: Uint8Array): PngInfo | null {
  if (bytes.length < 26 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) return null
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== "IHDR") return null
  const u32 = (o: number) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0
  const colorType = bytes[25]
  // 4 = grey + alpha, 6 = RGBA. A tRNS chunk can add transparency to other types; not checked here.
  return { width: u32(16), height: u32(20), hasAlpha: colorType === 4 || colorType === 6 }
}

// Letters and digits, each part starting with a letter, at least two parts: valid both as an iOS bundle ID and an
// Android package (which allows no hyphens).
const BUNDLE_ID_RE = /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*)+$/

export function validateBundleId(id: string): string | undefined {
  if (!id) return "Enter a bundle ID"
  if (id.length > 150) return "Use at most 150 characters"
  if (!BUNDLE_ID_RE.test(id)) return "Use parts like com.yourname.app: letters and digits, each part starting with a letter"
  return undefined
}

/** Older projects got this placeholder prefix; it is nobody's real domain. */
export const isPlaceholderBundleId = (id: string) => id.startsWith("com.anything.")

export type ReadinessItem = { id: string; level: "error" | "warn"; message: string }

const AUTH_HOOK_PATH = "hooks/useAuth.ts"
const isScreenCode = (path: string) => /\.tsx?$/.test(path) && path !== AUTH_HOOK_PATH && !path.startsWith("stores/")

// Handlers that do nothing: `() => {}` and `() => undefined`, the stubs a model leaves behind for "later".
const DEAD_HANDLER_RE = /\bonPress=\{\s*(?:async\s*)?\(\s*\)\s*=>\s*(?:\{\s*\}|undefined)\s*\}/
const DELETE_ACCOUNT_CALL_RE = /\bdeleteAccount\b/
const SIGN_OUT_CALL_RE = /\bsignOut\b/
const REPORT_OR_BLOCK_RE = /\b(?:report|block)\b/i

const importsPackage = (source: string, pkg: string) => source.includes(`"${pkg}"`) || source.includes(`'${pkg}'`)

/** Collections other people's content shows up in: everyone can read it and people can add to it. */
const isUserGenerated = (c: DataCollection) => {
  const access = resolveAccess(c.access)
  return access.read === "public" && access.create !== "none"
}

/** Rules from real rejection causes that need the app's source; `files` are the project files by path. */
function checkSource(files: Record<string, string>, collections: DataCollection[], plugins: string[]): ReadinessItem[] {
  const items: ReadinessItem[] = []
  const code = Object.entries(files).filter(([path]) => isScreenCode(path))
  const hasAccounts = AUTH_HOOK_PATH in files

  // Apple 5.1.1(v): an app that lets people create an account must let them delete it inside the app.
  if (hasAccounts && !code.some(([, source]) => DELETE_ACCOUNT_CALL_RE.test(source))) {
    items.push({ id: "deleteAccount", level: "error", message: "The app has accounts but no way to delete one. Apple rejects that: ask the AI to add a Delete account button to the profile or settings screen." })
  }

  if (hasAccounts && !code.some(([, source]) => SIGN_OUT_CALL_RE.test(source))) {
    items.push({ id: "signOut", level: "warn", message: "People can sign in but not out, so nobody can switch accounts on one phone: ask the AI to add a Sign out button." })
  }

  const dead = code.filter(([, source]) => DEAD_HANDLER_RE.test(source))
  if (dead.length) {
    items.push({ id: "deadButtons", level: "warn", message: `Buttons that do nothing when tapped (in ${dead.map(([p]) => p).join(", ")}): reviewers tap everything, and Apple rejects unfinished features.` })
  }

  // Apple 1.2: an app where people see each other's content needs a way to report it and to block people.
  if (hasAccounts && collections.some(isUserGenerated) && !code.some(([, source]) => REPORT_OR_BLOCK_RE.test(source))) {
    items.push({ id: "ugcModeration", level: "warn", message: "People see each other's posts, but nothing in the app lets them report content or block someone, which Apple requires for user-generated content." })
  }

  for (const p of STORE_PERMISSIONS) {
    const used = code.some(([, source]) => importsPackage(source, p.plugin))
    const declared = plugins.includes(p.plugin)
    if (declared && !used) items.push({ id: `unusedPlugin:${p.plugin}`, level: "warn", message: `${p.plugin} asks for the ${p.label.toLowerCase()} permission but no screen uses it: remove it, or Apple asks why.` })
    if (used && !declared) items.push({ id: `missingPlugin:${p.plugin}`, level: "warn", message: `A screen uses ${p.plugin} but app.json doesn't declare it, so the ${p.label.toLowerCase()} permission text won't ship.` })
  }
  return items.filter((item, i) => items.findIndex((o) => o.id === item.id) === i)
}

export function checkStoreReadiness(input: {
  hasIcon: boolean
  privacyUrl: string | null
  bundleId: string
  plugins: string[]
  permissionText: Record<string, string>
  files: Record<string, string>
  collections: DataCollection[]
  /** Present when the app sends push notifications. */
  /** `sent`: the app's backend sends its pushes (a backend of its own whose provider has push). */
  push?: { firebase: boolean; sent: boolean }
}): ReadinessItem[] {
  const items: ReadinessItem[] = []
  if (input.push && !input.push.sent) items.push({ id: "pushBackend", level: "warn", message: "Push notifications are sent by the app's own backend: connect it to a backend that sends pushes (Integrations, Backend), or no pushes go out." })
  if (input.push && !input.push.firebase) items.push({ id: "pushFirebase", level: "warn", message: "Push notifications: upload google-services.json from Firebase (Integrations, Push notifications), or the Android app gets no pushes." })
  if (!input.hasIcon) items.push({ id: "icon", level: "warn", message: "No app icon yet: the build will use Expo's default icon." })
  if (!input.privacyUrl) items.push({ id: "privacy", level: "warn", message: "No privacy policy URL: both app stores ask for one in the listing." })
  if (isPlaceholderBundleId(input.bundleId)) items.push({ id: "bundleId", level: "warn", message: `The bundle ID ${input.bundleId} is a placeholder: choose your own before the first build.` })
  for (const p of permissionsNeeded(input.plugins)) {
    if (!input.permissionText[p.id]?.trim()) {
      items.push({ id: `permission:${p.id}`, level: "warn", message: `${p.label}: explain why the app needs it, or iOS shows a generic message Apple may reject.` })
    }
  }
  return [...items, ...checkSource(input.files, input.collections, input.plugins)]
}

// The privacy policy goes in the store listing, and the icon and bundle ID are fixed into the build already (the fix
// is a new build), so a submission waits for these, and for an app with accounts but no delete-account action,
// which Apple always rejects. Permission texts and the source heuristics stay warnings: they can be wrong.
const SUBMIT_BLOCKERS = new Set(["icon", "privacy", "bundleId", "deleteAccount"])

export const submitBlockers = (items: ReadinessItem[]) => items.filter((i) => SUBMIT_BLOCKERS.has(i.id))

/** Google Play tracks `eas submit` can upload to (eas.json `track`). */
export const PLAY_TRACKS = [
  { id: "internal", label: "Internal testing" },
  { id: "alpha", label: "Closed testing (alpha)" },
  { id: "beta", label: "Open testing (beta)" },
  { id: "production", label: "Production" },
] as const
export type PlayTrack = (typeof PLAY_TRACKS)[number]["id"]

export const isPlayTrack = (v: unknown): v is PlayTrack => PLAY_TRACKS.some((t) => t.id === v)

/** The app's Apple ID in App Store Connect (App Information page): digits only. */
export const isAscAppId = (v: string) => /^\d{1,20}$/.test(v)
