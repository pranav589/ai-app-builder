import { usedPackageRoots } from "@app/shared/app-project/prune"
import { activeThemeOf, type ThemePackage } from "@app/shared/app-runtime/theme"
import type { FileMap } from "@app/shared/verify/types"

export const NOTIFICATION_ICON_PATH = "assets/notification-icon.png"
// A 96x96 white bell on transparency: Android draws the status bar icon from the alpha alone, so without one it shows a plain square.
const ICON = "iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAACEklEQVR42u3d4W2DMBCG4YyQERiBETICI3gEj8AGjMAIjJARPIJHYIRroiI1SqOENNDznd+Tvj9R1B9+zMEBSg8iciB6YREAAIAAAAABAAACwOrES5L8VFo+A2DnHO8W/r7S8h0Adsqzxb9FAGCntrO2IgA6u9/cUWAJ4N0CAABaEACchLkMBWCDNJeES8YVAOPy3QaAz6fe+Gbvf3Q0xJKn41J3+3UXz7JdzcvfbAB4nn7jhX8E0QPwO+2HreYvrakF4Dth513/7GgItQME0a9QK0AJi6+OwOIrI2idcOcCAWaNE3PpN9X+u5J3gF7Kr94rQFNo63nUihqPAKPYqdEbwNHI7r89Co6eAKLYq+gJIBkESF4AGrFbjQeAYBggeAAYDAMMHgDOhgHOHgCyYYDsAcB6AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAALxO5wCgswpg5UWsV7Xri1o8CVtXZ2sAUfxVtALQit9qLQAkxwCpdIBB/NdQKsBJ6qlTaQDXN4lzRQBZNnp7eiuASeqrqRSATuqtThvAy7SrNiUz7SpPyUy7ylNyzbeZi7htDQAAAAAAAAAAGAQg/A8ZAIhjgCJ6dM0AWz5fyADoPmOYAND9jYkAgF4bypyEdZ+2dQDo/dbcyGWoHsIozAGbt6O8sud3wiC269XRdIeRl8+CMAkTAAAgAABAAACAAAAAeZYv5UYcMrB/VsUAAAAASUVORK5CYII="

/**
 * expo-notifications' build options for an app that uses it: the bell and the theme colour on Android, and no push
 * entitlement on iOS, since reminders are local and the entitlement needs an Apple push key.
 */
export function notificationConfig(files: FileMap, themes: ThemePackage | undefined): { appJson?: string; binaries: Record<string, Buffer> } {
  const appJson = files["app.json"]
  if (!appJson || !usedPackageRoots(files).has("expo-notifications")) return { appJson, binaries: {} }
  let doc: { expo?: { plugins?: (string | [string, object])[] } }
  try {
    doc = JSON.parse(appJson)
  } catch {
    return { appJson, binaries: {} }
  }
  const plugins = doc.expo?.plugins ?? []
  const at = plugins.findIndex((p) => (Array.isArray(p) ? p[0] : p) === "expo-notifications")
  const existing = plugins[at]
  const color = activeThemeOf(themes)?.colors.primary
  const options = { icon: "./" + NOTIFICATION_ICON_PATH, ...(color ? { color } : {}), enableRemoteNotifications: false, ...(Array.isArray(existing) ? existing[1] : {}) }
  const entry: [string, object] = ["expo-notifications", options]
  doc.expo = { ...doc.expo, plugins: at < 0 ? [...plugins, entry] : plugins.map((p, i) => (i === at ? entry : p)) }
  return { appJson: JSON.stringify(doc, null, 2) + "\n", binaries: { [NOTIFICATION_ICON_PATH]: Buffer.from(ICON, "base64") } }
}
