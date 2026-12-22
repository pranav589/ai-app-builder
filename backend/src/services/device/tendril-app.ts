// The Tendril app: one Expo development build, shared by every project, for phone previews of apps Expo Go can't run
// (needsTendrilApp in shared/app-project/prune.ts). It holds every native package a project may use, at the versions the
// projects are bundled with, so both come from the same list. scripts/tendril-app.ts writes it out to be built.

import { packageJson } from "@/lib/app-project/templates"
import { signedDownloadUrl } from "@/lib/storage"
import { OPTIONAL_PLUGINS } from "@app/shared/app-project/prune"
import { SDK_RUNTIME_VERSION } from "./export"

export const TENDRIL_APP = {
  /**
   * Raise with every change to its native side (a package, plugin, patch or the Expo SDK). Projects then ask people to
   * update, so build and upload that version before the server asking for it is deployed.
   */
  version: 1,
  package: "in.co.tendril.preview",
  scheme: "tendril",
  expoProjectId: "be14eaeb-f63d-4a36-a715-f4be16421c76",
}

/** Packages of the Tendril app itself. */
const OWN_PACKAGES = { "expo-dev-client": "~58.0.23", "expo-updates": "~58.0.24", "patch-package": "^8.0.1" }
/** The version the patches in backend/tendril-app/patches/ are made for: they are checked again on every Expo upgrade. */
const LAUNCHER_VERSION = "58.1.1"

const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n"

/** The Tendril app's package.json, app.json and eas.json; its other files are in backend/tendril-app/. */
export function tendrilAppConfig(): Record<string, string> {
  const base = JSON.parse(packageJson("tendril-preview"))
  return {
    "package.json": json({
      ...base,
      main: "index.js",
      scripts: { postinstall: "patch-package --error-on-fail" },
      dependencies: { ...base.dependencies, ...OWN_PACKAGES },
      overrides: { "expo-dev-launcher": LAUNCHER_VERSION },
    }),
    "app.json": json({
      expo: {
        name: "Tendril Preview",
        slug: "tendril-preview",
        owner: "tendril-app",
        scheme: TENDRIL_APP.scheme,
        version: `${TENDRIL_APP.version}.0.0`,
        orientation: "default",
        userInterfaceStyle: "automatic",
        icon: "./icon.png",
        runtimeVersion: SDK_RUNTIME_VERSION,
        // expo-updates opens a project's stored build, but only when it has an address of its own; this one is never asked.
        updates: { url: "https://updates.invalid/manifest" },
        android: {
          package: TENDRIL_APP.package,
          versionCode: TENDRIL_APP.version,
          adaptiveIcon: { foregroundImage: "./adaptive-icon.png", backgroundColor: "#1c1c1c" },
          googleServicesFile: "./google-services.json",
        },
        plugins: [
          ["expo-dev-client", { launchMode: "most-recent", toolsButton: false, skipOnboarding: true, showMenuAtLaunch: false }],
          "expo-router",
          "expo-font",
          ...OPTIONAL_PLUGINS,
          "./plugin.js",
        ],
        extra: { eas: { projectId: TENDRIL_APP.expoProjectId } },
      },
    }),
    "eas.json": json({
      cli: { appVersionSource: "local" },
      build: { preview: { developmentClient: true, distribution: "internal", android: { gradleCommand: ":app:assembleDebug -PreactNativeArchitectures=arm64-v8a" } } },
    }),
  }
}

/** Where a build is stored (scripts/tendril-app.ts uploads it there). */
export const tendrilAppKey = () => `tendril-app/tendril-preview-${TENDRIL_APP.version}.apk`

export const tendrilAppDownloadUrl = () => signedDownloadUrl(tendrilAppKey())

/** A link that opens a project in the Tendril app, or `fallbackUrl` on a phone without it. An intent: link, so Android starts our app and no other. */
export function openInTendrilLink(manifestUrl: string, fallbackUrl: string): string {
  const { scheme, package: pkg } = TENDRIL_APP
  return `intent://?__expo_url=${encodeURIComponent(manifestUrl)}#Intent;scheme=${scheme};package=${pkg};S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`
}
