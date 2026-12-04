// What a store build needs from the creator, and the checks shown before building. Pure: shared by the backend
// (validation, applying settings to app.json) and the publish dialog (the checklist).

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

export function checkStoreReadiness(input: {
  hasIcon: boolean
  privacyUrl: string | null
  bundleId: string
  plugins: string[]
  permissionText: Record<string, string>
}): ReadinessItem[] {
  const items: ReadinessItem[] = []
  if (!input.hasIcon) items.push({ id: "icon", level: "warn", message: "No app icon yet: the build will use Expo's default icon." })
  if (!input.privacyUrl) items.push({ id: "privacy", level: "warn", message: "No privacy policy URL: both app stores ask for one in the listing." })
  if (isPlaceholderBundleId(input.bundleId)) items.push({ id: "bundleId", level: "warn", message: `The bundle ID ${input.bundleId} is a placeholder: choose your own before the first build.` })
  for (const p of permissionsNeeded(input.plugins)) {
    if (!input.permissionText[p.id]?.trim()) {
      items.push({ id: `permission:${p.id}`, level: "warn", message: `${p.label}: explain why the app needs it, or iOS shows a generic message Apple may reject.` })
    }
  }
  return items
}

// The privacy policy goes in the store listing, and the icon and bundle ID are fixed into the build already (the fix
// is a new build), so a submission waits for these. Permission texts stay warnings.
const SUBMIT_BLOCKERS = new Set(["icon", "privacy", "bundleId"])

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
