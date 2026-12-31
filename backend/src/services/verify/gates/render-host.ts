// The host side of a render check, shared by the jsdom render gate (render-core.ts, in its sandboxed child) and the
// browser layout gate (responsive.ts): the in-memory app backend a screen talks to, the theme, the compiled modules and
// the list of routes to open. Nothing here executes AI-written code, so the API process may import it.

import { createHash } from "node:crypto"

import { compileForPreview, importsOf, isCodeFile, projectExports, resolveProjectImport, type ProjectExports } from "@app/shared/app-project/project"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { restToOp } from "@app/shared/app-runtime/rest-ops"
import type { AppTheme } from "@app/shared/app-runtime/theme"
import { screenFile } from "@app/shared/manifest/routes"
import type { AppManifest } from "@app/shared/manifest/schema"
import { hasOwnTabBar, TAB_BAR_PATH } from "@app/shared/manifest/tab-bar"
import type { Workspace } from "@app/shared/verify/types"
import { changesEveryScreen, isCompilerOwned } from "@app/shared/verify/ownership"
import { runAppOp } from "../../app-backend/app-ops"
import { memoryServices } from "../../app-backend/memory"

export type Rec = Record<string, unknown> & { id: string; createdAt: string }
export type Snapshot = { collections: Record<string, Rec[]>; settings: Record<string, unknown>; user: { name: string; email: string } | null }

// ---------------------------------------------------------------- in-memory backend

const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

export function makeSnapshot(ws: Workspace): Snapshot {
  const collections: Record<string, Rec[]> = {}
  let settings: Record<string, unknown> = {}
  let user: Snapshot["user"] = null
  try {
    const seed = JSON.parse(ws.files["data/seed.json"] ?? "{}") as {
      collections?: Record<string, Record<string, unknown>[]>
      settings?: Record<string, unknown>
      user?: { name: string; email: string }
    }
    for (const [name, rows] of Object.entries(seed.collections ?? {})) {
      collections[name] = rows.map((r, i) => ({ ...r, id: String(r.id ?? `${name}-${i + 1}`), createdAt: (r.createdAt as string) ?? new Date().toISOString() }))
    }
    settings = seed.settings ?? {}
    user = seed.user ?? null
  } catch {
    // No seed yet (e.g. a brand new app mid-build); render with empty data.
  }
  return { collections, settings, user }
}

/**
 * The data model the screens were written against, read from the app's own data/schema.json. Access rules are
 * dropped: this gate checks that screens render and run their data flow, not who may do what, and the sample
 * user is signed in while seed rows have no owner, so owner rules would fail every edit of seed data.
 */
export function gateModel(ws: Workspace): DataModel {
  let collections: DataModel["collections"] = []
  try {
    const schema = JSON.parse(ws.files["data/schema.json"] ?? "[]") as Omit<DataModel["collections"][number], "seed">[]
    collections = schema.map(({ access: _access, ...c }) => ({ ...c, seed: [] }))
  } catch {
    // No schema yet (a brand new app mid-build): no collections are declared.
  }
  return { collections, settings: {}, user: { name: "", email: "" }, hash: "" }
}

/** A connected screen's @/lib/api call (axios -> "http" RPC, see shims/api.ts), run through the real op dispatcher on an in-memory provider, so filters, pages, expanded relations and counts behave as they will against a database. */
export async function handleHttp(snap: Snapshot, model: DataModel, args: Record<string, unknown>): Promise<unknown> {
  const op = restToOp(String(args.method ?? "GET"), String(args.url ?? ""), args.data)
  // A route the server doesn't have used to answer null here; keep that, so an unsupported call doesn't block a mount.
  if (!op) return null
  return runAppOp({ services: memoryServices(snap, model), model, session: "render-gate", declaredOnly: false }, op)
}

export function handleRpc(snap: Snapshot, method: string, args: Record<string, unknown>): unknown {
  const collection = typeof args.collection === "string" ? args.collection : ""
  switch (method) {
    case "db.insert": {
      const rec: Rec = { ...(args.values as Record<string, unknown>), id: newId(), createdAt: new Date().toISOString() }
      snap.collections[collection] = [rec, ...(snap.collections[collection] ?? [])]
      return rec
    }
    case "db.update": {
      const rows = snap.collections[collection] ?? []
      const i = rows.findIndex((r) => r.id === args.id)
      if (i === -1) throw new Error("That item no longer exists.")
      rows[i] = { ...rows[i], ...(args.patch as Record<string, unknown>), id: String(args.id), updatedAt: new Date().toISOString() }
      return rows[i]
    }
    case "db.remove":
      snap.collections[collection] = (snap.collections[collection] ?? []).filter((r) => r.id !== args.id)
      return null
    case "kv.set":
      snap.settings[String(args.key)] = args.value
      return null
    default:
      // auth.*, storage.upload, theme.set, ui.*: no-ops. Not meaningful headless, and never block a mount.
      return null
  }
}

const FALLBACK_THEME: AppTheme = {
  id: "default",
  name: "Default",
  mode: "light",
  radius: "soft",
  colors: {
    primary: "#2f5bea",
    onPrimary: "#ffffff",
    primarySoft: "#e8eefd",
    accent: "#f59e0b",
    onAccent: "#111111",
    background: "#f6f7f9",
    surface: "#ffffff",
    surfaceAlt: "#f0f1f4",
    text: "#111318",
    textMuted: "#5f6470",
    border: "#e4e6ea",
    success: "#16a34a",
    warning: "#d97706",
    danger: "#dc2626",
  },
}

export function activeTheme(ws: Workspace): AppTheme {
  try {
    const pkg = JSON.parse(ws.files["theme/themes.json"] ?? "{}") as { activeId?: string; themes?: AppTheme[] }
    const themes = pkg.themes ?? []
    return themes.find((t) => t.id === pkg.activeId) ?? themes[0] ?? FALLBACK_THEME
  } catch {
    return FALLBACK_THEME
  }
}

// Compiled files by path, project exports and source. A check changes one or two files, yet every check compiled the
// whole app again (on the API's main thread for the layout gate). Bounded by size, oldest out first.
const COMPILE_CACHE_BYTES = 20_000_000
const compileCache = new Map<string, string>()
let compileCacheBytes = 0

function compileCached(p: string, code: string, exports: ProjectExports, exportsKey: string): string {
  const key = createHash("sha1").update(p).update("\0").update(exportsKey).update("\0").update(code).digest("hex")
  const hit = compileCache.get(key)
  if (hit !== undefined) {
    compileCache.delete(key)
    compileCache.set(key, hit)
    return hit
  }
  const out = compileForPreview(p, code, exports)
  compileCache.set(key, out)
  compileCacheBytes += out.length
  for (const [k, v] of compileCache) {
    if (compileCacheBytes <= COMPILE_CACHE_BYTES) break
    compileCache.delete(k)
    compileCacheBytes -= v.length
  }
  return out
}

export function compileWorkspace(ws: Workspace): Record<string, string> {
  const exports = projectExports(ws.files)
  // A file's output depends on what the project's other files export (missing imports are added from it).
  const exportsKey = createHash("sha1").update(JSON.stringify(exports)).digest("hex")
  const compiled: Record<string, string> = {}
  for (const [p, code] of Object.entries(ws.files)) {
    if (!isCodeFile(p) && !p.endsWith(".json")) continue
    try {
      compiled[p] = compileCached(p, code, exports, exportsKey)
    } catch (e) {
      // Left out, it was reported as "Cannot find <file>" and the AI rewrote a file that was there. The parse gate only
      // reads the files a change touched, so a broken untouched one (a platform template's included) shows up first here.
      const message = `${p} is broken: ${e instanceof Error ? e.message : e}`
      console.error(`[verify] ${message}`)
      compiled[p] = `throw new Error(${JSON.stringify(message)})`
    }
  }
  return { ...compiled, ...ws.packageModules }
}

// ---------------------------------------------------------------- routes to check

const SCREEN_PATH = /^app\/.+\.(tsx|ts|jsx|js)$/
const isLayoutOrEntry = (p: string) => /_layout\.(tsx|ts|jsx|js)$/.test(p) || isCompilerOwned(p)

export function pathnameOf(screenPath: string): string {
  const segs = screenPath
    .slice(4)
    .replace(/\.(tsx|ts|jsx|js)$/, "")
    .split("/")
  const url = segs.filter((s) => !/^\(.*\)$/.test(s))
  if (url[url.length - 1] === "index") url.pop()
  return "/" + url.join("/")
}

/** Only changed screens, and screens that import a changed component/lib file (transitively one level). */
export function screensToCheck(ws: Workspace, changed?: string[]): string[] {
  const screens = Object.keys(ws.files).filter((p) => SCREEN_PATH.test(p) && !isLayoutOrEntry(p))
  if (!changed) return screens
  // A change to the app's style or a kit component it replaced can move every screen.
  if (changed.some(changesEveryScreen)) return screens
  const changedSet = new Set(changed)
  const touched = (p: string) => {
    if (changedSet.has(p)) return true
    const code = ws.files[p]
    if (!code) return false
    return importsOf(code).some((spec) => {
      if (!spec.startsWith("@/") && !spec.startsWith(".")) return false
      const resolved = resolveProjectImport(p, spec, ws.files)
      return resolved !== null && changedSet.has(resolved)
    })
  }
  // No screen imports the app's own tab bar: the layout draws it, over every tab.
  const manifest = ws.manifest as AppManifest | undefined
  const underBar = new Set(manifest && touched(TAB_BAR_PATH) ? manifest.navigation.tabs.map((id) => screenFile(manifest, id)) : [])
  return screens.filter((p) => underBar.has(p) || touched(p))
}

/** How many tabs the app's own tab bar must show; 0 when it has none and the platform draws the bar. */
export function ownTabCount(ws: Workspace): number {
  const manifest = ws.manifest as AppManifest | undefined
  return manifest && hasOwnTabBar(manifest, ws.files) ? manifest.navigation.tabs.length : 0
}

/**
 * The first seed id of each collection, collections the screen's code names first (`useEntry` names "entries"). A
 * detail screen opened with another collection's id only shows "not found", so a crash in its found state went unseen.
 */
export function sampleIds(collections: Record<string, Rec[]>, code: string): string[] {
  const lower = code.toLowerCase()
  const named = (name: string) => [name, name.replace(/ies$/, "y").replace(/s$/, "")].some((n) => lower.includes(n.toLowerCase()))
  return Object.entries(collections)
    .filter(([, rows]) => rows[0])
    .sort(([a], [b]) => Number(named(b)) - Number(named(a)))
    .map(([, rows]) => rows[0].id)
}

export const readsParams = (code: string) => /\buse(Local|Global)?SearchParams\b|\buseParams\b/.test(code)

