// Turns a project's AppDoc into the FileMap the gates work on, and back.
// Ported from poc/verified-code/src/core/workspace.ts, plus (Phase 6) the
// manifest patch and recompile applyChangeSet now does.

import { BACKEND_CALLS_PATH, backendFeatures } from "@app/shared/app-backend/providers"
import { isUiFile } from "./gates/data-boundary"
import { withListLoading } from "./gates/loading-state"
import { autoImport, fixLibImports, fixSeedAccess, projectExports } from "@app/shared/app-project/project"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import type { DataModel } from "@app/shared/app-runtime/data-model"
import { compileManifest, dataFromManifest } from "@app/shared/manifest/compile"
import { CONNECT_BACKEND_STEPS } from "@/lib/agent/ai-needs-backend"
import { appClientFor } from "@/lib/app-backend/clients"
import { screenFile } from "@app/shared/manifest/routes"
import { TAB_BAR_PATH } from "@app/shared/manifest/tab-bar"
import { applyPatch, validateManifest, type AppManifest } from "@app/shared/manifest/schema"
import { connectedHooks, hooksForModel } from "@/lib/app-project/data-layer"
import { withCurrency } from "./currency"
import { dataFiles } from "@/lib/app-project/templates"
import { isAppOwned, isCompilerOwned, isPlatformOwned } from "@app/shared/verify/ownership"
import type { ChangeSet, Diagnostic, FileMap, Workspace } from "@app/shared/verify/types"

/** Screens' code (by path) plus every other project file, in one FileMap. */
export function workspaceFromDoc(doc: AppDoc): Workspace {
  const files: FileMap = { ...(doc.files ?? {}) }
  for (const s of doc.screens) if (s.path && s.code !== undefined) files[s.path] = s.code
  if (doc.themes && files[THEMES_PATH]) files[THEMES_PATH] = withActiveTheme(files[THEMES_PATH], doc.themes.activeId)
  const client = appClientFor(doc.backend)
  // Always the provider's current version, so an app connected before the file existed (or before it changed) has
  // what its next compiled push and API code import.
  if (client?.calls) files[BACKEND_CALLS_PATH] = client.calls
  return { files, manifest: doc.manifest, backend: doc.backend, queryClientModule: client?.queryClientModule, features: backendFeatures(doc.backend), packages: doc.packages }
}

const THEMES_PATH = "theme/themes.json"

/** Switching theme only records the choice on the doc, so the app's own copy of it is brought in line here, for every reader. */
function withActiveTheme(source: string, activeId: string): string {
  try {
    const pkg = JSON.parse(source) as { activeId?: string; themes?: { id: string }[] }
    if (pkg.activeId === activeId || !pkg.themes?.some((t) => t.id === activeId)) return source
    return JSON.stringify({ ...pkg, activeId }, null, 2) + "\n"
  } catch {
    return source
  }
}

/**
 * Writes a workspace's files back: screen code by path, everything else into
 * doc.files, and the manifest if it changed. A manifest screen that gained a
 * file becomes a new GeneratedScreen (so it shows up on the canvas); one the
 * manifest patch removed drops its entry.
 */
export function docFromWorkspace(doc: AppDoc, ws: Workspace): AppDoc {
  const manifest = (ws.manifest as AppManifest | undefined) ?? doc.manifest
  let screens = doc.screens.map((s) => {
    // A manifest change can move a screen's file (applyChangeSet moved it): the screen follows.
    const moved = manifest?.screens[s.id] && s.path && ws.files[s.path] === undefined ? screenFile(manifest, s.id) : undefined
    const path = moved && ws.files[moved] !== undefined ? moved : s.path
    return path && ws.files[path] !== undefined && (ws.files[path] !== s.code || path !== s.path) ? { ...s, path, code: ws.files[path], state: "ready" as const, error: undefined } : s
  })
  if (manifest) {
    screens = screens.filter((s) => manifest.screens[s.id])
    const known = new Set(screens.map((s) => s.id))
    for (const [id, screen] of Object.entries(manifest.screens)) {
      if (known.has(id)) continue
      const path = screenFile(manifest, id)
      const code = ws.files[path]
      if (code === undefined) continue
      screens.push({ id, name: screen.title, state: "ready", path, code })
    }
  }
  const allScreenPaths = new Set(screens.filter((s) => s.path).map((s) => s.path!))
  const files = Object.fromEntries(Object.entries(ws.files).filter(([p]) => !allScreenPaths.has(p)))
  // The runtime, data/seed.json and the backend's tables read the data model, not the manifest, so a
  // manifest edit to a collection (a new field, relation or access rule) must reach it or it stays types-only.
  const data = doc.data && manifest && manifest !== doc.manifest ? dataFromManifest(doc.data, manifest) : doc.data
  if (data && data !== doc.data && shape(data) !== shape(doc.data)) Object.assign(files, dataFiles(data))
  return { ...doc, screens, files, manifest, data: data && shape(data) === shape(doc.data) ? doc.data : data }
}

/** A data model's structure without its seed records, to tell "a collection changed" from "nothing did". */
const shape = (d: DataModel | undefined) => JSON.stringify(d?.collections.map(({ seed: _seed, ...c }) => c))

/** Finds `search` in `code`: exactly once, or once when comparing trimmed lines. */
function locate(code: string, search: string): { start: number; end: number } | null {
  const s = search.replace(/\n+$/, "")
  if (!s.trim()) return null
  const first = code.indexOf(s)
  if (first !== -1 && code.indexOf(s, first + 1) === -1) return { start: first, end: first + s.length }
  const lines = code.split("\n")
  const want = s.split("\n").map((l) => l.trim())
  while (want.length && !want[0]) want.shift()
  while (want.length && !want[want.length - 1]) want.pop()
  const hits: number[] = []
  for (let i = 0; i + want.length <= lines.length; i++) if (want.every((w, j) => lines[i + j].trim() === w)) hits.push(i)
  if (hits.length !== 1) return null
  const start = lines.slice(0, hits[0]).join("\n").length + (hits[0] ? 1 : 0)
  return { start, end: start + lines.slice(hits[0], hits[0] + want.length).join("\n").length }
}

const aiNames = (m: AppManifest) => [...Object.keys(m.server?.ai?.tasks ?? {}), ...Object.keys(m.server?.ai?.chats ?? {})]

// The AI runs on the app's backend, so an app without one can't get a new AI task or chat.
const addsAi = (before: AppManifest, after: AppManifest) => {
  const had = new Set(aiNames(before))
  return aiNames(after).some((name) => !had.has(name))
}

const AI_NEEDS_BACKEND =
  `AI features need the app to be connected to a backend, and this one isn't. Change no AI and make report_change tell the person to connect the backend first: ${CONNECT_BACKEND_STEPS}, then ask again for the AI feature; do the rest of the request, if any.`

/**
 * Applies a ChangeSet to a copy of the workspace: file writes, edits and
 * deletes. (From Phase 6: the manifest patch and recompile too.) Returns the
 * new workspace, or diagnostics when the change can't even be applied.
 */
export function applyChangeSet(base: Workspace, cs: ChangeSet): { ws?: Workspace; changed: string[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = []
  const files: FileMap = { ...base.files }
  const changed = new Set<string>()
  let manifest = base.manifest as AppManifest | undefined

  if (cs.manifestPatch.length) {
    if (!manifest) return { changed: [], diagnostics: [{ gate: "manifest", code: "no_manifest", severity: "error", message: "This project has no manifest to patch yet." }] }
    const patched = applyPatch(manifest, cs.manifestPatch)
    if (patched.error) return { changed: [], diagnostics: [{ gate: "manifest", code: "patch_failed", severity: "error", message: patched.error }] }
    const validated = validateManifest(patched.doc)
    if (!validated.manifest) return { changed: [], diagnostics: validated.diagnostics }
    if ((base.backend?.provider ?? "local") === "local" && addsAi(manifest, validated.manifest))
      return { changed: [], diagnostics: [{ gate: "manifest", code: "ai_needs_backend", severity: "error", message: AI_NEEDS_BACKEND }] }
    manifest = validated.manifest
  }

  for (const ch of cs.files) {
    if (ch.path.includes("..")) {
      diagnostics.push({ gate: "policy", code: "path_not_allowed", severity: "error", file: ch.path, message: `"${ch.path}" is not a valid project path.` })
      continue
    }
    if (!isAppOwned(ch.path)) {
      diagnostics.push({
        gate: "policy",
        code: isPlatformOwned(ch.path) ? "platform_owned" : isCompilerOwned(ch.path) ? "compiler_owned" : "path_not_allowed",
        severity: "error",
        file: ch.path,
        message: isPlatformOwned(ch.path)
          ? `${ch.path} is a platform file; it can't be changed this way.`
          : isCompilerOwned(ch.path)
            ? `${ch.path} is generated and will be overwritten by the compiler; it can't be written directly.`
            : `${ch.path} is outside the writable paths (screens under app/, components/**, lib/**).`,
      })
      continue
    }
    if (ch.op === "delete") {
      delete files[ch.path]
    } else if (ch.op === "write") {
      files[ch.path] = ch.content.replace(/\r\n/g, "\n")
    } else {
      let code = files[ch.path]
      if (code === undefined) {
        diagnostics.push({ gate: "parse", code: "edit_missing_file", severity: "error", file: ch.path, message: `Cannot edit ${ch.path}: the file doesn't exist. Write the whole file instead.` })
        continue
      }
      let ok = true
      for (const h of ch.hunks) {
        const at = locate(code, h.search)
        if (!at) {
          diagnostics.push({
            gate: "parse",
            code: "edit_no_match",
            severity: "error",
            file: ch.path,
            message: `A SEARCH block didn't match ${ch.path} exactly once. Send the whole file instead.\nSEARCH was:\n${h.search.slice(0, 400)}`,
          })
          ok = false
          break
        }
        code = code.slice(0, at.start) + h.replace.replace(/\n+$/, "") + code.slice(at.end)
      }
      if (ok) files[ch.path] = code
    }
    changed.add(ch.path)
  }
  if (diagnostics.length) return { changed: [...changed], diagnostics }

  // A missing import is the model's most common slip, and it's a name the
  // project already has (its own exports or a well-known API); fix it
  // deterministically rather than spending a repair round on it. Retired
  // once first-pass rates show the model doesn't need it anymore.
  const exports = projectExports(files)
  for (const path of changed) {
    if (!isAppOwned(path)) continue
    const code = files[path]
    if (code === undefined) continue // deleted
    const imported = autoImport(fixSeedAccess(fixLibImports(path, code, files), files), exports)
    const loading = isUiFile(path) ? withListLoading(imported) : imported
    const fixed = base.currency ? withCurrency(loading, base.currency) : loading
    if (fixed !== code) {
      console.info(`[verify] fixed imports, loading state or currency in ${path}`)
      files[path] = fixed
    }
  }

  // Writing or deleting the app's own tab bar switches the tabs layout with no manifest change.
  const tabBarSwitched = (files[TAB_BAR_PATH] === undefined) !== (base.files[TAB_BAR_PATH] === undefined)
  if (manifest && (cs.manifestPatch.length || tabBarSwitched)) {
    const generated = compileManifest(manifest, { queryClientModule: base.queryClientModule, features: base.features, files })
    for (const [path, code] of Object.entries(generated)) {
      if (files[path] !== code) changed.add(path)
      files[path] = code
    }
    // A layout the compiler no longer writes (a tab that stopped hosting a stack, tabs that became a drawer) would still route,
    // a launch-link redirect to a copy that is gone would open nothing, and an API client for APIs the app dropped would
    // still be imported. The files it always writes are never missing from `generated`.
    for (const path of Object.keys(files)) {
      if (isCompilerOwned(path) && generated[path] === undefined) {
        delete files[path]
        changed.add(path)
      }
    }
    const before = base.manifest as AppManifest | undefined
    // A collection the patch adds gets its connected client's hook, as a build gives it, replacing any the model wrote:
    // the model copies the hooks it sees, and an app's first collection has none, so it kept the records on the phone.
    const client = base.backend && appClientFor(base.backend)
    const added = Object.keys(manifest.collections).filter((name) => !before?.collections[name])
    if (client && added.length) {
      for (const [path, code] of Object.entries(connectedHooks(dataFromManifest(undefined, manifest), added, client))) {
        if (files[path] !== code) changed.add(path)
        files[path] = code
      }
    }
    // A field the patch adds reaches the hooks of the collections that were there: they name every column they read and save.
    if (before) {
      for (const [path, code] of Object.entries(hooksForModel(files, dataFromManifest(undefined, before), dataFromManifest(undefined, manifest), client ?? "local"))) {
        changed.add(path)
        files[path] = code
      }
    }
    const [was, now] = [before?.app.currency, manifest.app.currency]
    // An app from before currencies were named has none to change from: all its amounts are in the one it names now.
    if (now && was !== now) {
      for (const [path, code] of Object.entries(files)) {
        if (!isAppOwned(path) || !/\.tsx?$/.test(path)) continue
        const priced = withCurrency(code, now, was)
        if (priced === code) continue
        changed.add(path)
        files[path] = priced
      }
    }
    for (const id of Object.keys(manifest.screens)) {
      const path = screenFile(manifest, id)
      // A screen the patch moved (pushed within a tab, put in a group) keeps its code, unless the change wrote it anew.
      const from = before?.screens[id] ? screenFile(before, id) : undefined
      if (from && from !== path && files[path] === undefined && files[from] !== undefined) {
        files[path] = files[from]
        delete files[from]
        changed.add(path).add(from)
      }
    }
    // A screen declared in the manifest needs a file in the same change (or already written earlier); the model forgetting one is the mistake this catches.
    for (const id of Object.keys(manifest.screens)) {
      const path = screenFile(manifest, id)
      if (files[path] === undefined) {
        diagnostics.push({
          gate: "manifest",
          code: "screen_missing_file",
          severity: "error",
          file: path,
          message: `The manifest has a screen "${id}" but no file at ${path}. Call write_file for "${path}" in the same turn.`,
        })
      }
    }
    if (diagnostics.length) return { changed: [...changed], diagnostics }
  }

  // Everything but files and manifest is kept: a repair round must still compile the connected layout, and the
  // import and type checks must still see the app's added packages.
  return { ws: { ...base, manifest, files }, changed: [...changed].sort(), diagnostics: [] }
}
