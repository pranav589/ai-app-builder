// Phase 10: exports a project's current files as a real, standalone Expo
// SDK 58 project at .device/<projectId>/, so it can run through a real
// Metro bundler and open on a real phone via Expo Go. This app's own
// projects are already real Expo Router projects (unlike the POC, which had
// its own in-memory router), so the files need no remapping: every path in
// `files` is already where a real Expo project expects it.
//
// Ported from poc/verified-code/src/expo/export.ts: babel/metro config and
// .gitignore. Dependencies are shared across every export (installed once
// with `npm run device:deps`) rather than reinstalled per project, so
// exporting is instant; node_modules is a directory junction into that
// shared install, not a copy.

import fs from "node:fs"
import path from "node:path"

import { ALL_CLIENT_DEPENDENCIES } from "@/lib/app-backend/clients"
import { EXPO_GO_PACKAGES } from "@app/shared/app-project/native-catalog"
import { releasedPackages } from "@/lib/native-releases/catalog"
import { withDependencies } from "@/lib/app-project/api-client"
import { packageJson } from "@/lib/app-project/templates"
import { scaffoldFiles } from "@app/shared/app-project/scaffold"
import type { FileMap } from "@app/shared/verify/types"
import { assetPluginSource, DEVICE_ASSET_PLUGIN, DEVICE_ENTRY, DEVICE_ERRORS, errorReporterSource, liveEntrySource } from "./live-entry"

// The backend runs from backend/, but the exports and the shared Expo install live at the repo root (gitignored there).
export const DEVICE_ROOT = path.resolve(process.cwd(), "..", ".device")
/** Metro's transform cache, kept here (not in the OS temp dir) so a reboot or tmp cleanup doesn't make the next bundle re-transform React Native and Expo from scratch. */
export const METRO_CACHE_DIR = path.join(DEVICE_ROOT, "_cache", "metro")
export const SDK_DEPS_DIR = path.join(DEVICE_ROOT, "_deps", "sdk-58")
/** scripts/device-preview.ts always starts Metro on this port, so the bundle gate and the QR dialog can both assume it without asking the running process. */
export const METRO_PORT = 8081
/** Matches templates.ts's pinned `expo: "~58.0.25"`. Metro computes both of these for a dev manifest via @expo/config's full resolution; a hosted build's hand-written manifest (lib/device/manifest.ts) has to set them itself since it only has the project's raw app.json. */
export const SDK_VERSION = "58.0.0"
export const SDK_RUNTIME_VERSION = `exposdk:${SDK_VERSION}`

export class DeviceDepsMissingError extends Error {
  constructor(outdated = false) {
    super(
      outdated
        ? `The shared Expo dependencies are out of date with the packages generated apps use. Run "npm run device:deps" again, then try again.`
        : `The shared Expo dependencies aren't installed yet. Run "npm run device:deps" once, then try again.`
    )
  }
}

/**
 * The shared node_modules every export links to; same dependency list a real export actually ships
 * (including what each backend client adds), so it's never short a package. A package
 * missing here isn't an export error: Metro finds it by walking up to the repo root's node_modules,
 * which brings that copy's own `react` along -- two Reacts in one bundle, and a white screen on launch.
 */
export function sharedDepsPackageJson(): string {
  const base = packageJson("device-preview-shared-deps")
  // The packages Expo Go carries (shared/app-project/native-catalog.ts) are here too, so a project that adds one finds the real module.
  const catalog = Object.fromEntries(Object.entries(EXPO_GO_PACKAGES).filter(([name]) => !(name in (JSON.parse(base).dependencies ?? {}))))
  // What the Tendril app was given since the catalog (community libraries, released packages) is here too, for the same reason.
  const added = Object.fromEntries(Object.entries(releasedPackages()).map(([name, { version }]) => [name, version]))
  return withDependencies(base, { ...catalog, ...added, ...ALL_CLIENT_DEPENDENCIES })
}

function writeFile(file: string, content: string) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

/**
 * Writes `files` (and babel/metro/.gitignore) to `<deviceRoot>/<projectId>/`,
 * linking node_modules to the shared install at `<deviceRoot>/_deps/sdk-58/`.
 * Throws DeviceDepsMissingError until `npm run device:deps` has been run
 * once. `deviceRoot` defaults to DEVICE_ROOT; tests pass a temp directory.
 */
export function exportExpoProject(projectId: string, files: FileMap, deviceRoot = DEVICE_ROOT): string {
  return syncExpoProject(projectId, files, deviceRoot).dir
}

/** Top-level entries that aren't project files: the shared install's link, Metro's own state (and the types Expo generates), the lane's state file. */
const NOT_PROJECT_FILES = new Set(["node_modules", ".expo", "expo-env.d.ts", "device-lane.json"])

/** Expo's CLI rewrites these on every start (adds .expo to .gitignore, tweaks tsconfig include), so once written they're left alone: comparing would call them changed every time. Neither affects the bundle. */
const EXPO_EDITED = new Set([".gitignore", "tsconfig.json"])

function listProjectFiles(dir: string, rel = ""): string[] {
  return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const p = rel ? `${rel}/${e.name}` : e.name
    if (!rel && NOT_PROJECT_FILES.has(e.name)) return []
    return e.isDirectory() ? listProjectFiles(dir, p) : [p]
  })
}

/** The device build's entry (loads the live-reload client, then the app's own router entry). */
function withDeviceEntry(files: FileMap): FileMap {
  const pkg = files["package.json"]
  if (!pkg) return files
  return {
    ...files,
    "package.json": JSON.stringify({ ...JSON.parse(pkg), main: DEVICE_ENTRY }, null, 2) + "\n",
    [DEVICE_ENTRY]: liveEntrySource,
    [DEVICE_ERRORS]: errorReporterSource,
  }
}

/**
 * Like exportExpoProject, but also says which files actually changed. Only changed
 * files are written and only vanished ones removed: a running Metro watches this
 * directory, so wiping and rewriting it would make every edit look like a rebuild
 * of the whole app.
 */
export function syncExpoProject(projectId: string, files: FileMap, deviceRoot = DEVICE_ROOT): { dir: string; changed: string[] } {
  const sdkDepsDir = path.join(deviceRoot, "_deps", "sdk-58")
  if (!fs.existsSync(path.join(sdkDepsDir, "node_modules"))) throw new DeviceDepsMissingError()
  // The install only changes when device:deps reruns. Exporting against a stale
  // one ships whatever versions npm resolved back then: a native module's JS
  // (e.g. react-native-worklets) one patch off from the copy built into Expo Go
  // crashes the app on launch, after the export itself succeeded.
  const installed = fs.existsSync(path.join(sdkDepsDir, "package.json")) ? fs.readFileSync(path.join(sdkDepsDir, "package.json"), "utf8") : ""
  if (installed !== sharedDepsPackageJson()) throw new DeviceDepsMissingError(true)

  // One copy for all projects: its path is part of Metro's cache keys (metroConfigForDevice).
  const assetPlugin = path.join(deviceRoot, "_deps", DEVICE_ASSET_PLUGIN)
  if (!fs.existsSync(assetPlugin) || fs.readFileSync(assetPlugin, "utf8") !== assetPluginSource) writeFile(assetPlugin, assetPluginSource)

  // This writes a local dev export, never deployed output; turbopackIgnore
  // stops the build from tracing (and bundling) the whole project just
  // because the path is dynamic.
  const outDir = path.join(/*turbopackIgnore: true*/ deviceRoot, projectId)
  const next = { ...withDeviceEntry(files), ...scaffoldFiles(projectId) }
  const changed: string[] = []
  for (const [p, content] of Object.entries(next)) {
    const file = path.join(/*turbopackIgnore: true*/ outDir, p)
    if (fs.existsSync(file) && (EXPO_EDITED.has(p) || fs.readFileSync(file, "utf8") === content)) continue
    writeFile(file, content)
    changed.push(p)
  }
  // A screen the AI has since deleted must not linger in a stale export.
  if (fs.existsSync(outDir)) {
    for (const p of listProjectFiles(outDir)) {
      if (p in next) continue
      fs.rmSync(path.join(outDir, p), { force: true })
      changed.push(p)
    }
  }

  const nodeModules = path.join(outDir, "node_modules")
  if (!fs.existsSync(path.join(nodeModules, "expo"))) {
    fs.rmSync(nodeModules, { force: true, recursive: true })
    // "junction" needs no elevated privileges on Windows; ignored (a plain symlink) elsewhere.
    try {
      fs.symlinkSync(path.join(sdkDepsDir, "node_modules"), nodeModules, "junction")
    } catch {
      fs.cpSync(path.join(sdkDepsDir, "node_modules"), nodeModules, { recursive: true })
    }
  }

  return { dir: outDir, changed }
}

// ---------------------------------------------------------------- device-lane state
//
// scripts/device-preview.ts and the Next.js dev server are separate
// processes; the only way the server's "Test on your phone" dialog
// (components/workspace/expo-qr.tsx) can know Metro is actually running,
// and at what URL, is this small state file the script writes while it's up
// and removes when it stops.

export type DeviceLaneState = { url: string; startedAt: string }

const statePath = (projectId: string) => path.join(/*turbopackIgnore: true*/ DEVICE_ROOT, projectId, "device-lane.json")

export function writeDeviceLaneState(projectId: string, state: DeviceLaneState) {
  writeFile(statePath(projectId), JSON.stringify(state, null, 2) + "\n")
}

export function clearDeviceLaneState(projectId: string) {
  fs.rmSync(statePath(projectId), { force: true })
}

/** Null when nothing is running (no script started, or it already stopped). */
export function readDeviceLaneState(projectId: string): DeviceLaneState | null {
  try {
    return JSON.parse(fs.readFileSync(statePath(projectId), "utf8"))
  } catch {
    return null
  }
}
