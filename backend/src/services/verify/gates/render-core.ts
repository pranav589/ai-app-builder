// Runs ONLY inside render-worker.ts, in a child process with no secrets in its environment and, where Node supports it,
// no file access beyond what it needs (see render.ts). The screens it mounts are AI-written code and a jsdom window is
// not a security boundary, so none of this may be imported into the API process.
//
// Mounts every changed screen headlessly, using the SAME preview bundle the
// live canvas runs (public/preview/runtime.js), so the gate and what the
// user actually sees behave identically. A jsdom window loads the real
// bundle; this file plays "host" over the same bridge protocol
// (lib/preview/protocol.ts) the browser side (components/workspace/app-runtime.tsx)
// speaks, answering RPCs with a tiny in-memory store instead of a real backend.
//
// jsdom's own postMessage doesn't set MessageEvent.source, which the bundle's
// bridge relies on (`if (e.source !== window.parent) return`) to accept a
// message; a standalone jsdom window does have `window.parent === window`
// (verified by hand), so host -> frame messages are dispatched manually as
// MessageEvents with `source` set to the window itself, satisfying that
// check without touching jsdom internals. Frame -> host messages use the
// bundle's own (real) postMessage call, which jsdom delivers to our
// listener just fine; we don't check `source` on that side.

import { readFileSync } from "node:fs"
import { JSDOM } from "jsdom"

import { BRIDGE_TAG, type FrameMessage, type HostMessage } from "@app/shared/preview/protocol"
import { compileForPreview, importsOf, isCodeFile, projectExports, resolveProjectImport } from "@app/shared/app-project/project"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { restToOp } from "@app/shared/app-runtime/rest-ops"
import type { AppTheme } from "@app/shared/app-runtime/theme"
import type { Diagnostic, GateResult, Workspace } from "@app/shared/verify/types"
import { runAppOp } from "../../app-backend/app-ops"
import { memoryServices } from "../../app-backend/memory"

// Handed over by render.ts, which knows where the preview bundle is: this process isn't allowed to go looking for it.
function runtimeJsPath(): string {
  const p = process.env.PREVIEW_RUNTIME_JS_PATH
  if (!p) throw new Error("PREVIEW_RUNTIME_JS_PATH is not set.")
  return p
}
const MAX_PRESSES_PER_SCREEN = 12
const READY_TIMEOUT_MS = 5000
const SETTLE_MS = 40

type Rec = Record<string, unknown> & { id: string; createdAt: string }
type Snapshot = { collections: Record<string, Rec[]>; settings: Record<string, unknown>; user: { name: string; email: string } | null }

type Env = {
  win: Window & typeof globalThis
  post: (msg: HostMessage) => void
  /** The current check's state; only one check runs at a time (the module-level lock below). */
  current: { onFrameMessage: (m: FrameMessage) => void } | null
}

let envPromise: Promise<Env> | null = null

function getEnv(): Promise<Env> {
  envPromise ??= createEnv().catch((e) => {
    envPromise = null
    throw e
  })
  return envPromise
}

async function createEnv(): Promise<Env> {
  const dom = new JSDOM(`<!doctype html><html><head></head><body><div id="root"></div></body></html>`, {
    runScripts: "dangerously",
    pretendToBeVisual: true,
    url: "http://localhost/",
  })
  const win = dom.window as unknown as Window & typeof globalThis

  // The generated screens run in this window inside the backend process, and a jsdom window is not a security
  // boundary: any function or object created by the backend and handed to the page exposes the backend's own
  // Function constructor (`fetch.constructor("return process")()`), and through it process.env. So everything the page
  // can reach is created by the page's own realm: these stubs are evaluated inside the window, and host -> frame
  // messages and the preview config are rebuilt with the window's own JSON.
  //
  // Stubs for what jsdom doesn't implement and the bundle (or React) touches. fetch stays pending so a render check
  // never depends on the network: hooks that call public APIs are checked in their loading state. React 19 reports
  // event-handler errors through the global reportError.
  win.eval(`(() => {
    class ResizeObserver { observe() {} unobserve() {} disconnect() {} }
    window.ResizeObserver = ResizeObserver
    window.matchMedia = () => ({ matches: false, media: "", addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true } })
    window.fetch = () => new Promise(() => {})
    window.reportError = (err) => window.dispatchEvent(new ErrorEvent("error", { message: err instanceof Error ? err.message : String(err), error: err }))
  })()`)

  const intoPage = <T>(value: T): T => win.JSON.parse(JSON.stringify(value))

  const env: Env = {
    win,
    post: (msg) => win.dispatchEvent(new win.MessageEvent("message", { data: intoPage({ ...msg, __app: BRIDGE_TAG }), source: win })),
    current: null,
  }

  win.addEventListener("message", (e: MessageEvent) => {
    const m = e.data as (FrameMessage & { __app?: string }) | null
    if (!m || m.__app !== BRIDGE_TAG) return
    env.current?.onFrameMessage(m)
  })

  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The preview bundle never reported ready.")), READY_TIMEOUT_MS)
    env.current = {
      onFrameMessage: (m) => {
        if (m.kind === "ready") {
          clearTimeout(timer)
          resolve()
        }
      },
    }
  })

  ;(win as unknown as { __PREVIEW_CFG__: unknown }).__PREVIEW_CFG__ = intoPage({ mode: "interactive", route: "/", platform: "ios", appName: "Verify" })
  const script = win.document.createElement("script")
  script.textContent = readFileSync(runtimeJsPath(), "utf8")
  win.document.body.appendChild(script)
  await ready
  env.current = null
  return env
}

// ---------------------------------------------------------------- in-memory backend

const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

function makeSnapshot(ws: Workspace): Snapshot {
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
function gateModel(ws: Workspace): DataModel {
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
async function handleHttp(snap: Snapshot, model: DataModel, args: Record<string, unknown>): Promise<unknown> {
  const op = restToOp(String(args.method ?? "GET"), String(args.url ?? ""), args.data)
  // A route the server doesn't have used to answer null here; keep that, so an unsupported call doesn't block a mount.
  if (!op) return null
  return runAppOp({ services: memoryServices(snap, model), model, session: "render-gate", declaredOnly: false }, op)
}

function handleRpc(snap: Snapshot, method: string, args: Record<string, unknown>): unknown {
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

function activeTheme(ws: Workspace): AppTheme {
  try {
    const pkg = JSON.parse(ws.files["theme/themes.json"] ?? "{}") as { activeId?: string; themes?: AppTheme[] }
    const themes = pkg.themes ?? []
    return themes.find((t) => t.id === pkg.activeId) ?? themes[0] ?? FALLBACK_THEME
  } catch {
    return FALLBACK_THEME
  }
}

function compileWorkspace(ws: Workspace): Record<string, string> {
  const exports = projectExports(ws.files)
  const compiled: Record<string, string> = {}
  for (const [p, code] of Object.entries(ws.files)) {
    if (!isCodeFile(p) && !p.endsWith(".json")) continue
    try {
      compiled[p] = compileForPreview(p, code, exports)
    } catch {
      // A file that doesn't compile is caught by the parse gate already; skip it here.
    }
  }
  return compiled
}

// ---------------------------------------------------------------- routes to check

const SCREEN_PATH = /^app\/.+\.(tsx|ts|jsx|js)$/
const isLayoutOrEntry = (p: string) => /_layout\.(tsx|ts|jsx|js)$/.test(p) || p === "app/index.tsx"

function pathnameOf(screenPath: string): string {
  const segs = screenPath
    .slice(4)
    .replace(/\.(tsx|ts|jsx|js)$/, "")
    .split("/")
  const url = segs.filter((s) => !/^\(.*\)$/.test(s))
  if (url[url.length - 1] === "index") url.pop()
  return "/" + url.join("/")
}

/** Only changed screens, and screens that import a changed component/lib file (transitively one level). */
function screensToCheck(ws: Workspace, changed?: string[]): string[] {
  const screens = Object.keys(ws.files).filter((p) => SCREEN_PATH.test(p) && !isLayoutOrEntry(p))
  if (!changed) return screens
  const changedSet = new Set(changed)
  return screens.filter((p) => {
    if (changedSet.has(p)) return true
    const code = ws.files[p]
    if (!code) return false
    return importsOf(code).some((spec) => {
      if (!spec.startsWith("@/") && !spec.startsWith(".")) return false
      const resolved = resolveProjectImport(p, spec, ws.files)
      return resolved !== null && changedSet.has(resolved)
    })
  })
}

/**
 * The first seed id of each collection, collections the screen's code names first (`useEntry` names "entries"). A
 * detail screen opened with another collection's id only shows "not found", so a crash in its found state went unseen.
 */
function sampleIds(collections: Record<string, Rec[]>, code: string): string[] {
  const lower = code.toLowerCase()
  const named = (name: string) => [name, name.replace(/ies$/, "y").replace(/s$/, "")].some((n) => lower.includes(n.toLowerCase()))
  return Object.entries(collections)
    .filter(([, rows]) => rows[0])
    .sort(([a], [b]) => Number(named(b)) - Number(named(a)))
    .map(([, rows]) => rows[0].id)
}

const readsParams = (code: string) => /\buse(Local|Global)?SearchParams\b|\buseParams\b/.test(code)

// ---------------------------------------------------------------- the gate

/** Throws from the first checked screen, to prove this gate blocks it (render.ts decides when: VERIFY_DEBUG_INJECT=crash, never in production). */
const debugInject = (code: string): string => `throw new Error("VERIFY_DEBUG_INJECT=crash");\n${code}`

/** Loads the window and the preview bundle now, so the first real check doesn't pay for it. */
export const warmWindow = async (): Promise<void> => void (await getEnv())

export async function renderInWindow(ws: Workspace, changed: string[] | undefined, crashFirstScreen: boolean): Promise<GateResult> {
  const next = lock.then(() => check(ws, changed, crashFirstScreen))
  lock = next.catch(() => {})
  return next
}

let lock: Promise<unknown> = Promise.resolve()

async function check(ws: Workspace, changed: string[] | undefined, crashFirstScreen: boolean): Promise<GateResult> {
  const t0 = performance.now()
  const screens = screensToCheck(ws, changed)
  if (!screens.length) return { gate: "render", ok: true, ms: performance.now() - t0, diagnostics: [] }

  let env: Env
  try {
    env = await getEnv()
  } catch (e) {
    return { gate: "render", ok: false, ms: performance.now() - t0, diagnostics: [{ gate: "render", code: "bundle_load", severity: "error", message: `The preview bundle failed to load: ${e instanceof Error ? e.message : String(e)}` }] }
  }

  const compiled = compileWorkspace(ws)
  let injected = false
  for (const s of screens) {
    if (compiled[s] === undefined) continue
    if (!injected) {
      if (crashFirstScreen) compiled[s] = debugInject(compiled[s])
      injected = true
    }
  }

  const theme = activeTheme(ws)
  const diagnostics: Diagnostic[] = []

  env.post({ kind: "modules", modules: compiled, planned: [] })
  env.post({ kind: "theme", theme, themes: [theme] })

  const seedBase = makeSnapshot(ws)
  const model = gateModel(ws)
  let askedServer = false
  let snap: Snapshot = { collections: structuredClone(seedBase.collections), settings: { ...seedBase.settings }, user: seedBase.user }
  const pushData = () => env.post({ kind: "data", data: { collections: snap.collections, settings: snap.settings, user: snap.user, signedIn: !!snap.user } })
  pushData()

  const mount = async (route: string, press?: number) => {
    const errors: { message: string; file?: string }[] = []
    const logged: string[] = []
    const consoleError = console.error
    console.error = (...args: unknown[]) => logged.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(" "))
    env.current = {
      onFrameMessage: (m) => {
        if (m.kind === "error") errors.push({ message: m.message, file: m.file })
        else if (m.kind === "rpc") {
          // An "http" call goes through the real dispatcher, which is async; the legacy db./kv. calls are plain functions.
          if (m.method === "http") askedServer = true
          const run = m.method === "http" ? handleHttp(snap, model, m.args) : Promise.resolve().then(() => handleRpc(snap, m.method, m.args))
          run.then(
            (result) => {
              env.post({ kind: "rpc-result", id: m.id, result: result ?? null })
              if (/^(db\.|kv\.)/.test(m.method)) pushData()
            },
            (e) => env.post({ kind: "rpc-result", id: m.id, result: null, error: e instanceof Error ? e.message : String(e) })
          )
        }
      },
    }
    try {
      env.post({ kind: "reset", route })
      await new Promise((r) => setTimeout(r, SETTLE_MS))
      // The screen's own content, excluding header/tab-bar chrome (router.tsx testID="pv-screen-body"); a blank check against the whole page would always see the header's title text.
      const body = env.win.document.querySelector('[data-testid="pv-screen-body"]')
      const pressables = body ? [...body.querySelectorAll('[role="button"]')] : []
      let pressedLabel: string | undefined
      if (press !== undefined && pressables[press]) {
        const el = pressables[press] as HTMLElement
        pressedLabel = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 60)
        el.dispatchEvent(new env.win.MouseEvent("click", { bubbles: true, cancelable: true, view: env.win }))
        await new Promise((r) => setTimeout(r, SETTLE_MS))
      }
      const blank = !errors.length && !!body && !body.textContent?.trim() && !body.querySelector("input, textarea, img")
      for (const l of logged) if (/Maximum update depth|Too many re-renders|VirtualizedLists should never be nested/.test(l)) errors.push({ message: l.slice(0, 300) })
      return { errors, blank, buttons: pressables.length, pressedLabel }
    } finally {
      console.error = consoleError
      env.current = null
    }
  }

  const describe = (screen: string, label: string, r: Awaited<ReturnType<typeof mount>>) => {
    for (const err of r.errors.slice(0, 1)) {
      diagnostics.push({ gate: "render", code: label.startsWith("press") ? "press_error" : "render_error", severity: "error", file: err.file ?? screen, message: `Screen "${screen}" ${label}: ${err.message}` })
    }
    if (r.blank) diagnostics.push({ gate: "render", code: "blank_screen", severity: "error", file: screen, message: `Screen "${screen}" ${label} rendered nothing visible. Show content, a loading state or an EmptyState.` })
  }

  for (const screen of screens.sort()) {
    const route = pathnameOf(screen)
    const before = diagnostics.length

    const onOpen = await mount(route)
    describe(screen, "on open", onOpen)

    // A screen that reads its params is opened with a real record of every collection, since any of them may be its own.
    const code = ws.files[screen] ?? ""
    const ids = sampleIds(seedBase.collections, code).slice(0, readsParams(code) ? undefined : 1)
    for (const id of ids) {
      const found = diagnostics.length
      describe(screen, `with params {"id":"${id}"}`, await mount(`${route}?id=${encodeURIComponent(id)}`))
      if (diagnostics.length > found) break
    }
    if (ids.length) describe(screen, `with an id that doesn't exist`, await mount(`${route}?id=missing-00000000`))

    if (diagnostics.length === before) {
      for (let i = 0; i < Math.min(onOpen.buttons, MAX_PRESSES_PER_SCREEN); i++) {
        const r = await mount(route, i)
        if (r.errors.length) {
          describe(screen, `press "${r.pressedLabel ?? `button ${i + 1}`}"`, { ...r, blank: false })
          break
        }
      }
    }
  }

  // The app's React Query cache lives in the shared window and would answer the next check's queries with this one's data (a key like ["posts"] is common), so a window that made server calls is dropped.
  if (askedServer) {
    envPromise = null
    env.win.close()
  }
  const blocking = diagnostics.filter((d) => d.severity === "error")
  return { gate: "render", ok: blocking.length === 0, ms: performance.now() - t0, diagnostics }
}

// ---------------------------------------------------------------- layout outline

const MAX_OUTLINE_LINES = 80

/**
 * What a screen shows, as text the editing model can read: each visible piece of text with the space to its left and
 * right (jsdom has no layout, so this adds up the margins and padding of the element and everything around it), its
 * font size, and the file:line that wrote it. A kit/ file there means the text is drawn inside a kit component, so the
 * screen's own styles can't reach it. Not a screenshot: it can't show overlap, wrapping or animation.
 */
export async function outlineInWindow(ws: Workspace, screenPath: string): Promise<string> {
  const next = lock.then(() => outline(ws, screenPath))
  lock = next.catch(() => {})
  return next
}

async function outline(ws: Workspace, screenPath: string): Promise<string> {
  const env = await getEnv()
  const theme = activeTheme(ws)
  const snap = makeSnapshot(ws)
  env.post({ kind: "modules", modules: compileWorkspace(ws), planned: [] })
  env.post({ kind: "theme", theme, themes: [theme] })
  env.post({ kind: "data", data: { collections: snap.collections, settings: snap.settings, user: snap.user, signedIn: !!snap.user } })
  env.current = { onFrameMessage: () => {} }
  try {
    // A screen that reads an id (a detail screen) is shown with a sample record of the collection it most likely shows.
    const sampleId = sampleIds(snap.collections, ws.files[screenPath] ?? "")[0]
    env.post({ kind: "reset", route: pathnameOf(screenPath) + (sampleId ? `?id=${encodeURIComponent(sampleId)}` : "") })
    await new Promise((r) => setTimeout(r, SETTLE_MS * 4))
  } finally {
    env.current = null
  }
  const body = env.win.document.querySelector('[data-testid="pv-screen-body"]')
  if (!body) return ""
  const px = (v: string) => parseFloat(v) || 0
  const lines: string[] = []
  // Running totals down the tree: space left/right/above/below (margins and padding), the nearest gap between a
  // container's children and aspect ratio, and whether something up the tree centres its content sideways. jsdom has no layout, so these are as close to "where it sits" as it gets.
  type Acc = { l: number; r: number; t: number; b: number; gap: number; ratio: string; centered: boolean }
  const walk = (el: Element, acc: Acc, owner: string) => {
    const cs = env.win.getComputedStyle(el)
    const eid = el.getAttribute("data-eid")
    const here = eid ?? owner
    const next: Acc = {
      l: acc.l + px(cs.marginLeft) + px(cs.paddingLeft),
      r: acc.r + px(cs.marginRight) + px(cs.paddingRight),
      t: acc.t + px(cs.marginTop) + px(cs.paddingTop),
      b: acc.b + px(cs.marginBottom) + px(cs.paddingBottom),
      // jsdom keeps the gap shorthand as written and leaves row-gap at "normal", so both are read.
      gap: px(cs.rowGap) || px(cs.gap) || acc.gap,
      ratio: cs.aspectRatio && cs.aspectRatio !== "auto" ? cs.aspectRatio.replace(/\s/g, "") : acc.ratio,
      // A column centres sideways with alignItems, a row with justifyContent (react-native-web's default direction is column).
      centered: acc.centered || (cs.flexDirection === "row" ? cs.justifyContent === "center" : cs.alignItems === "center"),
    }
    const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim()
    const [file, line] = here.split(":")
    // Icon glyphs and the tab bar (no owning file) say nothing the person would point at.
    if (here !== "?:0" && lines.length < MAX_OUTLINE_LINES) {
      if (/[\p{L}\p{N}]/u.test(text)) {
        const centered = next.centered || cs.textAlign === "center"
        lines.push(`"${text.slice(0, 40)}" left ${next.l} right ${next.r} size ${px(cs.fontSize) || "?"} above ${next.t} below ${next.b}${next.gap ? ` gap ${next.gap}` : ""}${centered ? " centered" : ""} (${file}:${line})`)
      } else if (el.tagName === "IMG" || cs.backgroundImage !== "" && cs.backgroundImage !== "none") {
        lines.push(`[image] ${px(cs.width) || "?"}x${px(cs.height) || "?"} left ${next.l} right ${next.r} above ${next.t} below ${next.b}${next.ratio ? ` ratio ${next.ratio}` : ""} (${file}:${line})`)
      }
    }
    for (const c of el.children) walk(c, next, here)
  }
  walk(body, { l: 0, r: 0, t: 0, b: 0, gap: 0, ratio: "", centered: false }, "?:0")
  return lines.join("\n")
}
