import { STORE_ICON_PATH, STORE_PERMISSIONS, STORE_SPLASH_PATH } from "@app/shared/app-project/store-readiness"
import { GOOGLE_SERVICES_PATH } from "./firebase"

export type StoreAppConfig = {
  displayName: string | null
  hasIcon: boolean
  hasSplash: boolean
  splashBackground: string | null
  permissionText: Record<string, string>
  hasGoogleServices: boolean
}

type PluginEntry = string | [string, Record<string, unknown>]
const pluginName = (e: unknown) => (typeof e === "string" ? e : Array.isArray(e) ? e[0] : undefined)
const pluginOptions = (e: unknown): Record<string, unknown> => (Array.isArray(e) && e[1] && typeof e[1] === "object" ? e[1] : {})

/**
 * The app.json an export ships with the creator's store settings applied: the home-screen name, the icon and
 * splash files the export carries, and each permission text set on the plugin the app already uses (a text for a
 * permission the app doesn't use is left out, so it can't add a plugin the app has no package for), and the Firebase
 * file Android push needs.
 */
export function applyStoreSettings(appJsonText: string, c: StoreAppConfig): string {
  let doc: { expo?: Record<string, unknown> }
  try {
    doc = JSON.parse(appJsonText)
  } catch {
    return appJsonText
  }
  const expo: Record<string, unknown> = { ...(doc.expo ?? {}) }
  if (c.displayName?.trim()) expo.name = c.displayName.trim()
  if (c.hasIcon) expo.icon = `./${STORE_ICON_PATH}`
  if (c.hasGoogleServices) expo.android = { ...(expo.android as object | undefined), googleServicesFile: `./${GOOGLE_SERVICES_PATH}` }

  let plugins = (Array.isArray(expo.plugins) ? expo.plugins : []) as PluginEntry[]
  for (const p of STORE_PERMISSIONS) {
    const text = c.permissionText[p.id]?.trim()
    if (!text) continue
    plugins = plugins.map((e) => (pluginName(e) === p.plugin ? [p.plugin, { ...pluginOptions(e), [p.option]: text }] : e))
  }
  if (c.hasSplash || c.splashBackground) {
    const options = {
      ...(c.hasSplash ? { image: `./${STORE_SPLASH_PATH}` } : {}),
      ...(c.splashBackground ? { backgroundColor: c.splashBackground } : {}),
    }
    plugins = [...plugins.filter((e) => pluginName(e) !== "expo-splash-screen"), ["expo-splash-screen", options]]
  }
  expo.plugins = plugins
  return JSON.stringify({ ...doc, expo }, null, 2) + "\n"
}
