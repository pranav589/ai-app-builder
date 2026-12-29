// Builds the phone runtime (entry.ts) once per dependency set: `npm run device:runtime`, after `npm run device:deps`.
// It is an Expo project of its own next to the shared install, exported as a development bundle per platform. The
// server serves the result (files.ts) and the phone caches it, so a project's QR only has to send the project's code.

import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { gzipSync } from "node:zlib"

import { ALLOWED_PACKAGES } from "@app/shared/app-project/project"
import { BABEL_CONFIG, metroConfigGeneric } from "@app/shared/app-project/scaffold"
import type { FileMap } from "@app/shared/verify/types"
import { runExportCli } from "../build"
import { assertSharedDeps, DEVICE_ROOT, linkSharedDeps, sharedDepsPackageJson } from "../export"
import { DEVICE_ERRORS, errorReporterSource } from "../live-entry"
import { RUNTIME_ENTRY, runtimeEntrySource } from "./entry"

export const RUNTIME_DIR = path.join(DEVICE_ROOT, "_runtime", "sdk-58")
export const RUNTIME_PLATFORMS = ["android", "ios"] as const
export type RuntimePlatform = (typeof RUNTIME_PLATFORMS)[number]

const CURRENT = path.join(RUNTIME_DIR, "current.json")
const outDir = (version: string) => path.join(RUNTIME_DIR, "out", version)

// The shared install's packages the runtime leaves out: web-only ones, and fonts, whose files are served one by one
// instead (entry.ts). Those only the Tendril app has the native code for stay in: entry.ts loads a package only when the
// app imports it, and an app that imports one opens in the Tendril app, never in Expo Go.
const WEB_ONLY = new Set(["react-dom", "react-native-web"])
const isFontPackage = (name: string) => name.startsWith("@expo-google-fonts/")

/**
 * What compiled code may import and the runtime supplies: everything a device export can import (the shared install,
 * which includes the Expo Go catalog and the backend clients' packages), the allowed subpaths, and what Babel's
 * output itself asks for.
 */
export function runtimePackages(): string[] {
  const installed = Object.keys(JSON.parse(sharedDepsPackageJson()).dependencies as Record<string, string>).filter((name) => !WEB_ONLY.has(name) && !isFontPackage(name))
  // expo/virtual/env is where Babel's development transform reads process.env.EXPO_PUBLIC_* from.
  const compiled = ["react/jsx-runtime", "react/jsx-dev-runtime", "react/compiler-runtime", "expo/virtual/env"]
  return [...new Set([...installed, ...ALLOWED_PACKAGES, ...compiled])].sort()
}

function runtimeFiles(): FileMap {
  return {
    "package.json": JSON.stringify({ ...JSON.parse(sharedDepsPackageJson()), name: "tendril-phone-runtime", main: RUNTIME_ENTRY }, null, 2) + "\n",
    "app.json": JSON.stringify({ expo: { name: "Tendril preview", slug: "tendril-phone-runtime", newArchEnabled: true, plugins: ["expo-router"] } }, null, 2) + "\n",
    "babel.config.js": BABEL_CONFIG,
    "metro.config.js": metroConfigGeneric(),
    [RUNTIME_ENTRY]: runtimeEntrySource(runtimePackages()),
    [DEVICE_ERRORS]: errorReporterSource,
  }
}

/** Changes whenever the runtime's code or the packages it asks for do, so the server knows its build no longer fits. */
export function runtimeVersion(): string {
  return createHash("sha256").update(JSON.stringify(runtimeFiles())).digest("hex").slice(0, 16)
}

const bundleOf = (dir: string, platform: RuntimePlatform) =>
  path.join(dir, platform, JSON.parse(fs.readFileSync(path.join(dir, platform, "metadata.json"), "utf8")).fileMetadata[platform].bundle)

let served: { builtAt: number; id: string } | undefined

/**
 * What phones know a build by: a hash of the bundles themselves. Two builds of one version can differ, since a rebuild
 * may install newer packages, and a phone keeps a bundle whose name it already has: under the old name it would run the
 * old bundle with the new build's files, and miss the fonts it asks for.
 */
function buildId(dir: string): string {
  const builtAt = fs.statSync(CURRENT).mtimeMs
  if (served?.builtAt !== builtAt) {
    const hash = createHash("sha256")
    for (const platform of RUNTIME_PLATFORMS) hash.update(fs.readFileSync(bundleOf(dir, platform)))
    served = { builtAt, id: hash.digest("hex").slice(0, 16) }
  }
  return served.id
}

/** The built runtime's folder (one `expo export` per platform) and its build id, or null when it isn't built for the current version. */
export function readyRuntime(): { version: string; dir: string } | null {
  try {
    const { version } = JSON.parse(fs.readFileSync(CURRENT, "utf8")) as { version: string }
    const dir = outDir(version)
    return version === runtimeVersion() && fs.existsSync(dir) ? { version: buildId(dir), dir } : null
  } catch {
    return null
  }
}

export async function buildPhoneRuntime(): Promise<string> {
  assertSharedDeps()
  fs.mkdirSync(RUNTIME_DIR, { recursive: true })
  for (const [file, content] of Object.entries(runtimeFiles())) fs.writeFileSync(path.join(RUNTIME_DIR, file), content)
  linkSharedDeps(RUNTIME_DIR)
  const version = runtimeVersion()
  const target = outDir(version)
  fs.rmSync(target, { recursive: true, force: true })
  for (const platform of RUNTIME_PLATFORMS) {
    await runExportCli(RUNTIME_DIR, path.join(target, platform), platform, { dev: true })
    // Served compressed (routes in device.controller.ts): a quarter of the size for a phone's first download.
    const file = bundleOf(target, platform)
    fs.writeFileSync(`${file}.gz`, gzipSync(fs.readFileSync(file)))
  }
  // Only now: a server reading CURRENT meanwhile keeps serving the previous runtime.
  fs.writeFileSync(CURRENT, JSON.stringify({ version }) + "\n")
  for (const old of fs.readdirSync(path.join(RUNTIME_DIR, "out"))) if (old !== version) fs.rmSync(outDir(old), { recursive: true, force: true })
  return version
}
