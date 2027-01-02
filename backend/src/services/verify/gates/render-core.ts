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
import { TAB_BAR_PATH, TAB_BAR_TEST_ID } from "@app/shared/manifest/tab-bar"
import type { Diagnostic, GateResult, Workspace } from "@app/shared/verify/types"
import { activeTheme, compileWorkspace, gateModel, handleHttp, handleRpc, makeSnapshot, ownTabCount, pathnameOf, readsParams, sampleIds, screensToCheck, type Rec, type Snapshot } from "./render-host"

// Handed over by render.ts, which knows where the preview bundle is: this process isn't allowed to go looking for it.
function runtimeJsPath(): string {
  const p = process.env.PREVIEW_RUNTIME_JS_PATH
  if (!p) throw new Error("PREVIEW_RUNTIME_JS_PATH is not set.")
  return p
}
const MAX_PRESSES_PER_SCREEN = 12
const READY_TIMEOUT_MS = 5000
const SETTLE_MS = 40
const POLL_MS = 20
const SETTLE_POLLS = 2
const MOUNT_WAIT_MS = 1500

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
    // Never connects either: a live app would listen to its owner's real backend.
    window.WebSocket = class WebSocket extends EventTarget { static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3; readyState = 0; send() {} close() {} }
    // A Supabase app builds its client as it loads, which needs Headers.
    window.Headers ??= class Headers {
      #map = new Map()
      constructor(init) { for (const [k, v] of init instanceof Headers || Array.isArray(init) ? init : Object.entries(init ?? {})) this.append(k, v) }
      append(k, v) { const key = String(k).toLowerCase(); this.#map.set(key, this.#map.has(key) ? this.#map.get(key) + ", " + v : String(v)) }
      set(k, v) { this.#map.set(String(k).toLowerCase(), String(v)) }
      get(k) { return this.#map.get(String(k).toLowerCase()) ?? null }
      has(k) { return this.#map.has(String(k).toLowerCase()) }
      delete(k) { this.#map.delete(String(k).toLowerCase()) }
      forEach(fn) { this.#map.forEach((v, k) => fn(v, k, this)) }
      keys() { return this.#map.keys() }
      values() { return this.#map.values() }
      entries() { return this.#map.entries() }
      [Symbol.iterator]() { return this.#map.entries() }
    }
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

  ;(win as unknown as { __PREVIEW_CFG__: unknown }).__PREVIEW_CFG__ = intoPage({ mode: "interactive", route: "/", platform: "ios", appName: "Verify", everyRole: true })
  const script = win.document.createElement("script")
  script.textContent = readFileSync(runtimeJsPath(), "utf8")
  win.document.body.appendChild(script)
  await ready
  env.current = null
  return env
}

// ---------------------------------------------------------------- the gate
/**
 * What settle() watches: how many elements and how much text, not the markup. An animation (a progress ring, a
 * looping pulse, a Lottie) rewrites inline styles and SVG attributes on every frame, so the markup never stops
 * changing and every mount would wait out MOUNT_WAIT_MS; a screen still loading or rendering changes its elements.
 */
const pageShape = (body: HTMLElement, errors: number) => `${body.getElementsByTagName("*").length}:${body.textContent?.length ?? 0}:${errors}`

/** Waits until the page has stopped changing (as `fingerprint` sees it). A cold window compiles every module on its first mount, which a fixed pause could end before the screen had rendered or failed. */
async function settle(fingerprint: () => string): Promise<void> {
  let last = ""
  let quiet = 0
  for (let waited = 0; waited < MOUNT_WAIT_MS && quiet < SETTLE_POLLS; waited += POLL_MS) {
    await new Promise((r) => setTimeout(r, POLL_MS))
    const now = fingerprint()
    quiet = now === last ? quiet + 1 : 0
    last = now
  }
}


// How far up the React tree a button's handlers are read: the pressable itself, the kit component around it and
// the screen's own component that passed the handler down are all within a few fibers.
const HANDLER_DEPTH = 12

/**
 * What a press would run: the source of every onPress up a button's React fibers. Rows of one list run the same
 * code with different data, so they share a key and only the first is pressed (each press is a full remount); two
 * buttons built from one component but given different handlers (a Delete and a Share row) keep different keys.
 * A button whose fibers can't be read gets a key of its own, so it is always pressed.
 */
function handlerKey(el: Element, index: number): string {
  type Fiber = { memoizedProps?: { onPress?: unknown } | null; return?: Fiber | null }
  try {
    const fiberKey = Object.keys(el).find((k) => k.startsWith("__reactFiber$"))
    let fiber = fiberKey ? ((el as unknown as Record<string, Fiber>)[fiberKey] ?? null) : null
    const parts: string[] = []
    for (let depth = 0; fiber && depth < HANDLER_DEPTH; depth++, fiber = fiber.return ?? null) {
      const onPress = fiber.memoizedProps?.onPress
      if (typeof onPress === "function") parts.push(Function.prototype.toString.call(onPress))
    }
    return parts.length ? parts.join("\n") : `#${index}`
  } catch {
    // The props are the app's own objects (a getter or a Proxy can throw): such a button is simply pressed.
    return `#${index}`
  }
}

/** The index of the first button of each distinct handler key, in page order. */
export function distinctPresses(keys: string[]): number[] {
  const seen = new Set<string>()
  return keys.flatMap((k, i) => (seen.has(k) ? [] : (seen.add(k), [i])))
}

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
      await settle(() => pageShape(env.win.document.body, errors.length))
      // The screen's own content, excluding header/tab-bar chrome (preview-runtime/router/screens.tsx testID="pv-screen-body"); a blank check against the whole page would always see the header's title text.
      const body = env.win.document.querySelector('[data-testid="pv-screen-body"]')
      const pressables = body ? [...body.querySelectorAll('[role="button"]')] : []
      let pressedLabel: string | undefined
      if (press !== undefined && pressables[press]) {
        const el = pressables[press] as HTMLElement
        pressedLabel = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 60)
        el.dispatchEvent(new env.win.MouseEvent("click", { bubbles: true, cancelable: true, view: env.win }))
        await new Promise((r) => setTimeout(r, SETTLE_MS))
      }
      // A crash from before this mount (the root layout, as its files loaded) was reported to nobody: only its error card is left.
      const card = env.win.document.querySelector('[data-testid="pv-error-message"]')
      if (card && !errors.length) errors.push({ message: card.textContent ?? "The app failed to start." })
      const blank = !errors.length && !!body && !body.textContent?.trim() && !body.querySelector("input, textarea, img")
      for (const l of logged) if (/Maximum update depth|Too many re-renders|VirtualizedLists should never be nested/.test(l)) errors.push({ message: l.slice(0, 300) })
      return { errors, blank, buttons: press === undefined ? pressables.map(handlerKey) : [], pressedLabel }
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

  const steps: GateResult["steps"] = []
  for (const screen of screens.sort()) {
    const route = pathnameOf(screen)
    const before = diagnostics.length
    const startedAt = Date.now()

    const onOpen = await mount(route)
    describe(screen, "on open", onOpen)
    // Absent on the platform that keeps the native bar. One report is enough: every tab draws the same bar.
    const bar = env.win.document.querySelector(`[data-testid="${TAB_BAR_TEST_ID}"]`)
    const shown = bar?.querySelectorAll('[role="tab"]').length
    const tabCount = ownTabCount(ws)
    if (shown !== undefined && shown !== tabCount && !onOpen.errors.length && !diagnostics.some((d) => d.code === "tab_bar_tabs"))
      diagnostics.push({ gate: "render", code: "tab_bar_tabs", severity: "error", file: TAB_BAR_PATH, message: `The tab bar has ${shown} working tabs, but the app has ${tabCount}. Draw every item of the tabs prop as a Pressable from "react-native" with {...tab.button} spread on it (PressableScale replaces what it needs).` })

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
      for (const i of distinctPresses(onOpen.buttons).slice(0, MAX_PRESSES_PER_SCREEN)) {
        const r = await mount(route, i)
        if (r.errors.length) {
          describe(screen, `press "${r.pressedLabel ?? `button ${i + 1}`}"`, { ...r, blank: false })
          break
        }
      }
    }
    steps.push({ name: `mount ${screen}`, startedAt, ms: Date.now() - startedAt, problems: diagnostics.length - before })
  }

  // The app's React Query cache lives in the shared window and would answer the next check's queries with this one's data (a key like ["posts"] is common), so a window that made server calls is dropped.
  if (askedServer) {
    envPromise = null
    env.win.close()
  }
  const blocking = diagnostics.filter((d) => d.severity === "error")
  return { gate: "render", ok: blocking.length === 0, ms: performance.now() - t0, diagnostics, steps }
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
