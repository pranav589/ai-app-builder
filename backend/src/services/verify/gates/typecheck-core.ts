// Runs inside the typecheck worker thread (typecheck-worker.ts), never on the API's main thread: a check is
// synchronous and a project's first one takes over a second, which would freeze every user's requests meanwhile.
//
// A real TypeScript check against the real types of React Native, Expo
// Router and every allowed package (vendor/type-bundle), replacing a plain
// noResolve name check with real type errors. Ported from
// poc/verified-code/src/gates/typecheck.ts, with two differences: there is
// no separate SDK (a platform file like @/theme already lives in the
// workspace being checked, so it just needs the same @/* alias as everything
// else -- as do an app's own stores/**), and diagnostics are scoped to the files this change
// touched (`changed`) and the files importing them, like parse/policy: a project with pre-existing
// type errors in files an edit didn't touch shouldn't block that edit.

import path from "node:path"
import ts from "typescript"

import type { Diagnostic, GateName, GateResult, Workspace } from "@app/shared/verify/types"
import { importersOf } from "@app/shared/app-project/project"
import { changesEveryScreen } from "@app/shared/verify/ownership"
import { typeLookup } from "../../packages/location"
import { BACKEND_ROOT } from "./backend-root"

const slash = (p: string) => p.replace(/\\/g, "/")
/** vendor/type-bundle: every ALLOWED_PACKAGES package at the exact versions the exported app ships (npm run typebundle:install). */
const TYPE_BUNDLE_ROOT = slash(path.join(BACKEND_ROOT, "vendor/type-bundle"))
const VFS = `${TYPE_BUNDLE_ROOT}/.vfs`

const OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  esModuleInterop: true,
  resolveJsonModule: true,
  isolatedModules: true,
  lib: ["lib.es2022.d.ts"],
  types: [],
  baseUrl: VFS,
  paths: { "@/*": [`${VFS}/*`] },
}

/** A project's own added packages are found in the shared cache (packages/location.ts); the options are rebuilt when they change. */
const optionsFor = (packages: Record<string, string> = {}): { options: ts.CompilerOptions; stubs: string[] } => {
  const { paths, stubs } = typeLookup(packages)
  return { options: { ...OPTIONS, paths: { ...OPTIONS.paths, ...paths } }, stubs }
}

/**
 * Blocking error codes (everything else is a warning, so existing apps
 * aren't suddenly unfixable the day this gate ships). Syntax errors
 * (TS1xxx) block too, handled separately since they're a whole range.
 */
const BLOCKING_CODES = new Set([
  2304, 2552, // missing name
  2305, 2614, 2724, // missing export
  2307, // missing module
  2322, 2741, 2769, // props and assignment, including JSX props
  2345, 2554, 2555, // wrong arguments
  2339, // property doesn't exist
  2353, // an object with a property nothing reads: a handler for an event that never comes, a field that isn't saved
  // Comparison that can never be true. Mostly an expanded relation compared to an id (`e.trip_ === trip.id`), which
  // empties a detail screen's list while every other gate passes.
  2367,
  18047, 18048, // possibly null/undefined
  2786, // not a valid JSX component
])
const isBlocking = (code: number) => code < 2000 || BLOCKING_CODES.has(code)

const isScriptPath = (p: string) => /\.(tsx?|jsx?)$/.test(p)
const key = (f: string) => slash(f).toLowerCase()

// The type bundle and TypeScript's lib files never change while the server runs, so every project's service shares
// one parse of them: a registry of its own per service re-parsed the same ~1,000 React Native .d.ts files for each
// project, about 200 MB apiece (measured 2026-12-09).
const sharedDisk = new Map<string, ts.IScriptSnapshot | undefined>()
const sharedRegistry = ts.createDocumentRegistry()
const VFS_PREFIX = key(VFS) + "/"

/**
 * Every project's own files sit at the same virtual paths (VFS/app/...), so they must not share: those go to a
 * registry of this service's own, and everything else (read from disk) to the shared one.
 */
function projectRegistry(): ts.DocumentRegistry {
  const own = ts.createDocumentRegistry()
  const pick = (fileOrPath: string) => (key(fileOrPath).startsWith(VFS_PREFIX) ? own : sharedRegistry)
  return {
    acquireDocument: (fileName, ...rest) => pick(fileName).acquireDocument(fileName, ...rest),
    acquireDocumentWithKey: (fileName, ...rest) => pick(fileName).acquireDocumentWithKey(fileName, ...rest),
    updateDocument: (fileName, ...rest) => pick(fileName).updateDocument(fileName, ...rest),
    updateDocumentWithKey: (fileName, ...rest) => pick(fileName).updateDocumentWithKey(fileName, ...rest),
    releaseDocument: (fileName: string, settings: ts.CompilerOptions, kind?: ts.ScriptKind, format?: ts.ResolutionMode) =>
      pick(fileName).releaseDocument(fileName, settings, kind!, format),
    releaseDocumentWithKey: (p: ts.Path, bucket: ts.DocumentRegistryBucketKey, kind?: ts.ScriptKind, format?: ts.ResolutionMode) =>
      pick(p).releaseDocumentWithKey(p, bucket, kind!, format),
    getKeyForCompilationSettings: (settings) => sharedRegistry.getKeyForCompilationSettings(settings),
    reportStats: () => sharedRegistry.reportStats(),
  }
}

function createService() {
  const vfs = new Map<string, { name: string; text: string; version: number }>()
  let scriptNames: string[] = []
  let options = OPTIONS
  let addedKey = ""

  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => scriptNames,
    getScriptVersion: (f) => String(vfs.get(key(f))?.version ?? 0),
    getScriptSnapshot: (f) => {
      const v = vfs.get(key(f))
      if (v) return ts.ScriptSnapshot.fromString(v.text)
      if (!sharedDisk.has(f)) {
        const text = ts.sys.readFile(f)
        sharedDisk.set(f, text === undefined ? undefined : ts.ScriptSnapshot.fromString(text))
      }
      return sharedDisk.get(f)
    },
    getCurrentDirectory: () => TYPE_BUNDLE_ROOT,
    getCompilationSettings: () => options,
    getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
    fileExists: (f) => vfs.has(key(f)) || ts.sys.fileExists(f),
    readFile: (f) => vfs.get(key(f))?.text ?? ts.sys.readFile(f),
    readDirectory: ts.sys.readDirectory,
    directoryExists: (d) => {
      const k = key(d).replace(/\/$/, "") + "/"
      for (const name of vfs.keys()) if (name.startsWith(k)) return true
      return ts.sys.directoryExists(d)
    },
    getDirectories: ts.sys.getDirectories,
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
  }
  const service = ts.createLanguageService(host, projectRegistry())

  const rel = (f: string) => {
    const s = slash(f)
    if (s.startsWith(VFS + "/")) return s.slice(VFS.length + 1)
    if (s.startsWith(TYPE_BUNDLE_ROOT + "/")) return s.slice(TYPE_BUNDLE_ROOT.length + 1)
    return s
  }
  const lineText = (sf: ts.SourceFile, pos: number) => {
    const { line } = sf.getLineAndCharacterOfPosition(pos)
    const start = sf.getLineStarts()[line]
    const end = sf.getLineStarts()[line + 1] ?? sf.text.length
    return { line: line + 1, text: sf.text.slice(start, end).trim().slice(0, 240) }
  }

  function toDiagnostic(d: ts.Diagnostic): Diagnostic {
    const gate: GateName = "tsc"
    const out: Diagnostic = {
      gate,
      code: `TS${d.code}`,
      severity: d.category === ts.DiagnosticCategory.Error && isBlocking(d.code) ? "error" : "warning",
      message: ts.flattenDiagnosticMessageText(d.messageText, "\n"),
    }
    if (d.file && d.start !== undefined) {
      const { line, character } = d.file.getLineAndCharacterOfPosition(d.start)
      out.file = rel(d.file.fileName)
      out.line = line + 1
      out.column = character + 1
    }
    const related = (d.relatedInformation ?? [])
      .filter((r) => r.file && r.start !== undefined)
      .map((r) => ({ file: rel(r.file!.fileName), ...lineText(r.file!, r.start!) }))
    if (related.length) out.related = related
    return out
  }

  /** Brings the virtual project in line with the workspace and checks the files `changed` touched (everything, if omitted). */
  function check(ws: Workspace, changed?: string[]): GateResult {
    const t0 = performance.now()
    const wanted = new Set<string>()
    const names: string[] = []
    for (const [p, text] of Object.entries(ws.files)) {
      const name = `${VFS}/${p}`
      const k = key(name)
      wanted.add(k)
      const prev = vfs.get(k)
      if (!prev) vfs.set(k, { name, text, version: 1 })
      else if (prev.text !== text) vfs.set(k, { name, text, version: prev.version + 1 })
      if (isScriptPath(p)) names.push(name)
    }
    for (const k of [...vfs.keys()]) if (!wanted.has(k)) vfs.delete(k)
    // Rebuilt only when the packages change: a new options object makes TypeScript resolve every import again.
    const packagesKey = JSON.stringify(ws.packages ?? {})
    const added = optionsFor(ws.packages)
    if (packagesKey !== addedKey) ({ options } = added)
    addedKey = packagesKey
    scriptNames = [...names, ...added.stubs]

    // A style or kit-override change can break any screen that uses the kit, so none is left out. A changed or deleted
    // file can break the files that import it (a removed helper, a renamed export), so those are checked too.
    const scope = changed && !changed.some(changesEveryScreen) ? new Set([...changed, ...importersOf(changed, ws.files)].map((p) => key(`${VFS}/${p}`))) : null
    const diagnostics: Diagnostic[] = []
    for (const name of scriptNames) {
      if (scope && !scope.has(key(name))) continue
      for (const d of [...service.getSyntacticDiagnostics(name), ...service.getSemanticDiagnostics(name)]) diagnostics.push(toDiagnostic(d))
    }
    const blocking = diagnostics.filter((d) => d.severity === "error")
    return { gate: "tsc", ok: blocking.length === 0, ms: performance.now() - t0, diagnostics }
  }

  return { check }
}

type Service = ReturnType<typeof createService>

/**
 * Warm services by project key, least recently used first. Up to `max` are kept so concurrent builders don't evict
 * each other's (each costs a ~1.5 s cold check to rebuild); one unused for `idleMs` is dropped, so the ~0.1 GB each
 * holds comes back once its project goes quiet. `now` is passed in so tests need no clock.
 */
export function createServiceCache<T>(create: () => T, max: number, idleMs: number) {
  const entries = new Map<string, { value: T; lastUsed: number }>()
  const evictIdle = (now: number) => {
    for (const [k, e] of entries) if (now - e.lastUsed > idleMs) entries.delete(k)
  }
  return {
    get(key: string, now: number): T {
      evictIdle(now)
      const existing = entries.get(key)
      entries.delete(key) // re-inserted below, as most recently used
      const entry = { value: existing?.value ?? create(), lastUsed: now }
      entries.set(key, entry)
      while (entries.size > max) entries.delete(entries.keys().next().value!)
      return entry.value
    },
    evictIdle,
    size: () => entries.size,
  }
}

const services = createServiceCache(createService, 8, 3 * 60 * 1000)

/** Drops services idle too long; the worker calls this on a timer so memory returns without waiting for the next check. */
export const evictIdleServices = () => services.evictIdle(Date.now())

/** `projectKey` identifies which warm LanguageService to reuse; omit it only for one-off checks (e.g. tests). */
export function checkProject(ws: Workspace, changed?: string[], projectKey = "default"): GateResult {
  return services.get(projectKey, Date.now()).check(ws, changed)
}
