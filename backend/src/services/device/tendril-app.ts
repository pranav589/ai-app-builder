// The Tendril app: one Expo development build, shared by every project, for phone previews of apps Expo Go can't run
// (needsTendrilApp in shared/app-project/prune.ts). It holds every native package a project may use, at the versions the
// projects are bundled with, so both come from the same list: the template, the optional packages and the native catalog. scripts/tendril-app.ts writes it out to be built.

import { packageJson } from "@/lib/app-project/templates"
import { getRelease, signedReleaseUrl } from "@/lib/storage"
import { EXPO_GO_PACKAGES } from "@app/shared/app-project/native-catalog"
import { OPTIONAL_PLUGINS } from "@app/shared/app-project/prune"
import { releasedPackages } from "@/lib/native-releases/catalog"
import { SDK_RUNTIME_VERSION } from "./export"

export const TENDRIL_APP = {
  /**
   * Raise with every change to its native side (a package, plugin, patch or the Expo SDK). Projects then ask people to
   * update, so build and upload that version before the server asking for it is deployed.
   */
  version: 6,
  package: "in.co.tendril.preview",
  scheme: "tendril",
  expoProjectId: "be14eaeb-f63d-4a36-a715-f4be16421c76",
}

/**
 * The version of the newest Tendril app: the constant, or a release made since (services/native-releases), whichever is
 * higher. A build started for a release is generated with that release's version, so the two always agree.
 */
export const tendrilAppVersion = () => Math.max(TENDRIL_APP.version, ...Object.values(releasedPackages()).map((p) => p.since))

/** The home screen's manifest, which the app opens on every start (services/device/tendril-shell.ts). A build for another server sets TENDRIL_SHELL_URL. */
const shellUrl = () => process.env.TENDRIL_SHELL_URL ?? "https://api.tendril.co.in/api/device/tendril-shell/manifest"

/** Packages of the Tendril app itself. */
const OWN_PACKAGES = { "expo-dev-client": "~58.0.23", "expo-updates": "~58.0.24", "patch-package": "^8.0.1" }
/**
 * Catalog packages whose config plugin adds something the module needs to work (permissions); the others autolink
 * without one, and some plugins take options this build has none for.
 */
/**
 * Skia compiles a large C++ library, which got the build killed on Expo's worker (out of memory, in CMake). A project that
 * needs it gets the guarded loader's stand-in here, and runs for real in Expo Go.
 */
const NOT_IN_TENDRIL = ["@shopify/react-native-skia"]
const CATALOG_PLUGINS = ["expo-calendar", "expo-contacts", "expo-media-library", "expo-sensors", "expo-brightness", "react-native-ble-plx"]
/** The version the patches in backend/tendril-app/patches/ are made for: they are checked again on every Expo upgrade. */
const LAUNCHER_VERSION = "58.1.1"

const catalogForTendril = () => ({
  ...Object.fromEntries(Object.entries(EXPO_GO_PACKAGES).filter(([name]) => !NOT_IN_TENDRIL.includes(name))),
  ...Object.fromEntries(Object.entries(releasedPackages()).map(([name, { version }]) => [name, version])),
})

const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n"

/** The Tendril app's package.json, app.json and eas.json; its other files are in backend/tendril-app/. */
export function tendrilAppConfig(): Record<string, string> {
  // For apps made before @/map, which draw with Google's map: on Android it throws without a key, which closes the app.
  const mapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim()
  const base = JSON.parse(packageJson("tendril-preview"))
  return {
    "package.json": json({
      ...base,
      main: "index.js",
      scripts: { postinstall: "patch-package --error-on-fail" },
      dependencies: { ...catalogForTendril(), ...base.dependencies, ...OWN_PACKAGES },
      overrides: { "expo-dev-launcher": LAUNCHER_VERSION },
    }),
    "app.json": json({
      expo: {
        name: "Tendril Preview",
        slug: "tendril-preview",
        owner: "tendril-app",
        scheme: TENDRIL_APP.scheme,
        version: `${tendrilAppVersion()}.0.0`,
        orientation: "default",
        userInterfaceStyle: "automatic",
        icon: "./icon.png",
        runtimeVersion: SDK_RUNTIME_VERSION,
        // expo-updates opens a project's stored build, but only when it has an address of its own; this one is never asked.
        updates: { url: "https://updates.invalid/manifest" },
        android: {
          package: TENDRIL_APP.package,
          versionCode: tendrilAppVersion(),
          adaptiveIcon: { foregroundImage: "./adaptive-icon.png", backgroundColor: "#1c1c1c" },
          googleServicesFile: "./google-services.json",
        },
        plugins: [
          ["expo-dev-client", { launchMode: "launcher", toolsButton: false, skipOnboarding: true, showMenuAtLaunch: false }],
          "expo-router",
          "expo-font",
          ...OPTIONAL_PLUGINS,
          ...CATALOG_PLUGINS,
          // Its own plugin reads the key only from here, not from android.config.
          ...(mapsKey ? [["react-native-maps", { androidGoogleMapsApiKey: mapsKey }]] : []),
          "./plugin.js",
        ],
        extra: { eas: { projectId: TENDRIL_APP.expoProjectId }, tendrilShellUrl: shellUrl() },
      },
    }),
    "eas.json": json({
      cli: { appVersionSource: "local" },
      build: { preview: { developmentClient: true, distribution: "internal", android: { gradleCommand: ":app:assembleDebug -PreactNativeArchitectures=arm64-v8a" } } },
    }),
  }
}

/** Where a build is stored (scripts/tendril-app.ts uploads it there). */
export const tendrilAppKey = () => `tendril-app/tendril-preview-${tendrilAppVersion()}.apk`

export const tendrilAppDownloadUrl = () => signedReleaseUrl(tendrilAppKey())

/** Next to the build: its SHA-256, which scripts/tendril-app.ts writes on upload and the phone checks before it installs. */
export const tendrilAppMetaKey = () => tendrilAppKey().replace(/\.apk$/, ".json")

/** What an installed app needs to update itself to the version projects ask for, or null before that build is uploaded. */
export async function tendrilAppLatest(): Promise<{ version: number; sha256: string; url: string } | null> {
  const meta = await getRelease(tendrilAppMetaKey())
  if (!meta) return null
  return { version: tendrilAppVersion(), sha256: (JSON.parse(meta.toString()) as { sha256: string }).sha256, url: await tendrilAppDownloadUrl() }
}

/** A link that opens a project in the Tendril app, or `fallbackUrl` on a phone without it. An intent: link, so Android starts our app and no other. */
export function openInTendrilLink(manifestUrl: string, fallbackUrl: string): string {
  const { scheme, package: pkg } = TENDRIL_APP
  return `intent://?__expo_url=${encodeURIComponent(manifestUrl)}#Intent;scheme=${scheme};package=${pkg};S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`
}
