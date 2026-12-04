import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import { validateManifest, type AppManifest } from "@app/shared/manifest/schema"
import { isAppOwned } from "@app/shared/verify/ownership"
import type { FileMap } from "@app/shared/verify/types"
import { PLATFORM_KIT_FILES } from "./platform-kits"

// Every export (ZIP, GitHub, publish) carries this file, so a repository Tendril exported can be turned back into a
// project. A repo holds the app's code but not what the builder works from: the manifest, theme, data model and the
// files Tendril owns. That is all here. App source (screens, components, hooks, lib, stores) is left out on purpose:
// the repo's own files are the source of truth for it, so edits made on GitHub come back with an import.

export const TENDRIL_META_PATH = ".tendril/project.json"

const MAX_FILES = 200
const MAX_BYTES = 4_000_000

export type TendrilMeta = {
  v: 1
  name: string
  /** The backend provider the app was connected to, or "local". Importing a connected app isn't supported yet. */
  backend: string
  manifest: AppManifest
  themes?: AppDoc["themes"]
  data?: AppDoc["data"]
  shellHash?: string
  componentsHash?: string
  /** Files Tendril owns (config, theme, data, layouts, per-project modules), by path. The shared kits aren't repeated. */
  files: FileMap
}

/** null for an app without a manifest (an older, non-verified one): it can't be rebuilt from a repo. */
export function tendrilMetaFile(doc: AppDoc, files: FileMap, name: string): string | null {
  if (!doc.manifest) return null
  const owned = Object.fromEntries(Object.entries(files).filter(([path, code]) => !isAppOwned(path) && PLATFORM_KIT_FILES[path] !== code))
  const meta: TendrilMeta = {
    v: 1,
    name,
    backend: doc.backend.provider,
    manifest: doc.manifest,
    themes: doc.themes,
    data: doc.data,
    shellHash: doc.shellHash,
    componentsHash: doc.componentsHash,
    files: owned,
  }
  return JSON.stringify(meta, null, 2) + "\n"
}

export class TendrilMetaError extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v)
const SAFE_PATH = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[\w@()[\]+. \-/]+$/

/** Reads a project file from a repo. Strict: anything off is refused with a reason, since the repo isn't trusted. */
export function readTendrilMeta(text: string): TendrilMeta {
  if (text.length > MAX_BYTES) throw new TendrilMetaError("The project file in this repository is too large.")
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new TendrilMetaError("The project file in this repository isn't valid JSON.")
  }
  if (!isObject(raw) || raw.v !== 1) throw new TendrilMetaError("This repository's project file is from a different version of Tendril.")

  const { manifest, diagnostics } = validateManifest(raw.manifest)
  if (!manifest) throw new TendrilMetaError(`The app's manifest in this repository isn't valid: ${diagnostics[0]?.message ?? "unreadable"}.`)
  if (typeof raw.name !== "string" || !raw.name.trim()) throw new TendrilMetaError("The project file has no app name.")
  if (!isObject(raw.files)) throw new TendrilMetaError("The project file has no files.")
  const entries = Object.entries(raw.files)
  if (entries.length > MAX_FILES) throw new TendrilMetaError("The project file lists too many files.")
  const files: FileMap = {}
  for (const [path, code] of entries) {
    if (typeof code !== "string" || !SAFE_PATH.test(path)) throw new TendrilMetaError(`The project file has an unusable path: ${path.slice(0, 80)}.`)
    // App source comes from the repo's own files, never from here.
    if (!isAppOwned(path)) files[path] = code
  }
  const themes = raw.themes
  if (themes !== undefined && !(isObject(themes) && Array.isArray(themes.themes) && typeof themes.activeId === "string")) throw new TendrilMetaError("The app's theme in this repository isn't valid.")
  const data = raw.data
  if (data !== undefined && !(isObject(data) && Array.isArray(data.collections))) throw new TendrilMetaError("The app's data model in this repository isn't valid.")

  return {
    v: 1,
    name: raw.name.trim().slice(0, 80),
    backend: typeof raw.backend === "string" ? raw.backend : "local",
    manifest,
    themes: themes as TendrilMeta["themes"],
    data: data as TendrilMeta["data"],
    shellHash: typeof raw.shellHash === "string" ? raw.shellHash : undefined,
    componentsHash: typeof raw.componentsHash === "string" ? raw.componentsHash : undefined,
    files,
  }
}
