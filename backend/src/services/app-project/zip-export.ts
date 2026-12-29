import JSZip from "jszip"
import type { FileMap } from "@app/shared/verify/types"
import { readAppDoc, type AppDoc } from "@app/shared/app-runtime/app-doc"
import { withCurrentPlatform } from "@/lib/agent/verify-glue"
import { workspaceFromDoc } from "@/lib/verify/workspace"
import { readmeFile, scaffoldFiles } from "@app/shared/app-project/scaffold"
import { withBackend, type WithBackend } from "./with-backend"
import { getProvider } from "@/lib/app-backend/registry"
import { TENDRIL_META_PATH, tendrilMetaFile } from "./tendril-meta"
import { notificationConfig } from "./notification-config"
import { storeExportFiles } from "../store/store-settings.service"

/** Files that aren't text (app icon, splash image), by path. Kept apart from FileMap, which is text everywhere else. */
export type BinaryMap = Record<string, Buffer>
export type ExportBundle = { files: FileMap; binaries: BinaryMap }

/**
 * A project that was never built (a plan not yet approved) has no files: its export would be only the scaffold, which
 * can't run, and a build of it would fail. Plain message (no code), so the UI shows it as is.
 */
export function assertAppBuilt(files: FileMap) {
  if (!Object.keys(files).length) throw Object.assign(new Error("Build the app before exporting or publishing it."), { status: 409 })
}

export function assertProjectBuilt(previewScreens: unknown) {
  assertAppBuilt(workspaceFromDoc(readAppDoc(previewScreens)).files)
}

/**
 * The files of a project as a standalone Expo project. An app connected to a
 * backend provider gets the backend-calling `lib/backend` (see with-backend.ts).
 * The creator's store settings (name, icon, splash, permission texts) are applied
 * to app.json, with the images as binaries, so ZIP, GitHub and publish all agree.
 * Apps with a manifest also carry `.tendril/project.json`, so a repo can be imported back.
 * `selfHost` (ZIP and GitHub, which people take and run themselves) adds the
 * provider's server they can run instead of using the builder's, plus the
 * README that explains both.
 */
export async function buildExportFileMap(projectId: string, projectName: string, doc: AppDoc, opts: { selfHost?: boolean } = {}): Promise<ExportBundle> {
  const stored = workspaceFromDoc(doc)
  assertAppBuilt(stored.files)
  // Without this a fix to a platform file would only reach the app after its next edit.
  const { files } = withCurrentPlatform(stored)
  const backend = await withBackend(projectId, files)
  const extra = opts.selfHost ? backendExport(backend, doc) : null
  const exported: FileMap = { ...backend.files, ...scaffoldFiles(null), "README.md": readmeFile(projectName, extra?.readme ?? "") }
  // What a repo needs to be imported back as a project (see tendril-meta.ts).
  const meta = tendrilMetaFile(doc, files, projectName)
  if (meta) exported[TENDRIL_META_PATH] = meta
  const store = await storeExportFiles(projectId, exported["app.json"] ?? "")
  if (exported["app.json"]) exported["app.json"] = store.appJson
  const notifications = notificationConfig(exported, doc.themes)
  if (notifications.appJson) exported["app.json"] = notifications.appJson
  const binaries = { ...store.binaries, ...notifications.binaries }
  if (!extra) return { files: exported, binaries }
  const tsconfig = excludeFromTsconfig(exported["tsconfig.json"], Object.keys(extra.files))
  return { files: { ...exported, ...extra.files, ...(tsconfig ? { "tsconfig.json": tsconfig } : {}) }, binaries }
}

/** The backend's own files: the schema of a direct app, or the server an app reached through the builder can run itself. */
function backendExport({ provider }: WithBackend, { backend, data }: AppDoc) {
  if (backend.direct && backend.provider !== "local") return data ? getProvider(backend.provider).exportFiles(data, backend) : null
  return provider?.proxy?.selfHost() ?? null
}

/** The app's tsconfig globs every .ts file; the backend's own folders (server/, a provider's supabase/) aren't part of the app's type-check. */
export function excludeFromTsconfig(tsconfig: string | undefined, backendFiles: string[]): string | undefined {
  if (!tsconfig) return tsconfig
  const folders = [...new Set(backendFiles.flatMap((p) => (p.includes("/") ? [p.split("/")[0]] : [])))].sort()
  try {
    return JSON.stringify({ ...JSON.parse(tsconfig), exclude: [...folders, "node_modules"] }, null, 2) + "\n"
  } catch {
    return tsconfig
  }
}

export async function zipFileMap(files: FileMap, binaries: BinaryMap = {}): Promise<Buffer> {
  const zip = new JSZip()
  for (const [filePath, content] of Object.entries({ ...files, ...binaries })) {
    zip.file(filePath, content)
  }
  return await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  })
}
