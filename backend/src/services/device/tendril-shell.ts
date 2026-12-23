// The Tendril app's home screen: a small Expo Router app (backend/tendril-shell/) that the app opens like a project, from a fixed
// address, so changing it needs a new export (`npm run tendril-app -- --publish-shell`) and no new APK. Its only way into the
// native side is the TendrilHost module (backend/tendril-app/modules/tendril-host).
import { randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

import { packageJson } from "@/lib/app-project/templates"
import { getObjectJson, putObject } from "@/lib/storage"
import type { FileMap } from "@app/shared/verify/types"
import { runExportCli, uploadExport } from "./build"
import { DEVICE_ROOT, exportExpoProject } from "./export"
import { buildDeviceManifest } from "./manifest"

export const SHELL_PROJECT = "tendril-shell"
const SHELL_DIR = path.resolve(process.cwd(), "tendril-shell")
/** Names the export the app opens; publishing writes it last, so the app never sees a half-uploaded one. */
const LATEST_KEY = `device/${SHELL_PROJECT}/latest.json`

const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n"

function sourceFiles(dir: string, rel = ""): FileMap {
  return Object.assign(
    {},
    ...fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).map((e) => {
      const p = rel ? `${rel}/${e.name}` : e.name
      return e.isDirectory() ? sourceFiles(dir, p) : { [p]: fs.readFileSync(path.join(dir, p), "utf8") }
    })
  )
}

/** The shell as an Expo project: its sources plus the package.json, app.json and tsconfig every project has. */
/**
 * The oldest Tendril app the home screen runs on (it needs TendrilHost and the patched launcher). Older apps show the update
 * screen instead, so raise it only for something the home screen cannot do without: newer features check for themselves.
 */
const SHELL_NEEDS_APP = 3

export function shellFiles(): FileMap {
  return {
    ...sourceFiles(SHELL_DIR),
    "package.json": packageJson(SHELL_PROJECT),
    "app.json": json({
      expo: { name: "Tendril", slug: SHELL_PROJECT, scheme: "tendrilshell", version: "1.0.0", orientation: "portrait", userInterfaceStyle: "automatic", newArchEnabled: true, plugins: ["expo-router"] },
    }),
    "tsconfig.json": json({ extends: "expo/tsconfig.base", compilerOptions: { strict: true, paths: { "@/*": ["./*"] } }, include: ["**/*.ts", "**/*.tsx"] }),
  }
}

/** Exports the shell for Android and makes it the one the app opens. Returns where it was stored. */
export async function publishShell(): Promise<string> {
  const projectDir = exportExpoProject(SHELL_PROJECT, shellFiles())
  const buildId = `${Date.now()}-${randomBytes(4).toString("hex")}`
  const outDir = path.join(DEVICE_ROOT, "_hosted-export", SHELL_PROJECT, buildId)
  try {
    await runExportCli(projectDir, outDir, "android")
    const prefix = `device/${SHELL_PROJECT}/${buildId}/`
    await uploadExport(outDir, projectDir, prefix)
    await putObject(LATEST_KEY, Buffer.from(JSON.stringify({ prefix })), "application/json")
    return prefix
  } finally {
    fs.rmSync(outDir, { force: true, recursive: true })
  }
}

/** The manifest of the published shell, or null before the first publish. */
export async function getShellManifest(): Promise<object | null> {
  const latest = await getObjectJson<{ prefix: string }>(LATEST_KEY)
  if (!latest) return null
  const manifest = await buildDeviceManifest({ s3Prefix: latest.prefix, platform: "android", projectId: SHELL_PROJECT, projectName: "Tendril", liveUrl: "", errorsUrl: "", tendrilApp: SHELL_NEEDS_APP })
  if (!manifest) return null
  // There is no live preview or error list behind the shell: leaving these out keeps its entry from connecting to an empty address.
  const { expoClient } = (manifest as { extra: { expoClient: { extra: Record<string, unknown> } } }).extra
  delete expoClient.extra.deviceLive
  delete expoClient.extra.deviceErrors
  return manifest
}
