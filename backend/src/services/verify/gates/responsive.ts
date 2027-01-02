// The responsive gate: opens the screens a change touched in a real browser at several phone sizes, and reports what
// doesn't fit. The jsdom render gate has no layout, so an overflowing card, a clipped title or a button under the
// status bar passes it; Chromium lays the same preview bundle out for real (the in-page checks are in responsive-measure.ts).
//
// The screens are AI-written code, so the page gets no network at all, and nothing from the API process but the messages
// of the preview bridge. Chromium is its own sandboxed process. When there is no browser (a dev machine without one) or
// the time budget runs out, the gate steps aside with a warning: it must never fail a build for being unable to look.
//
// As with the layout rules, only a problem the edit added blocks: the same check runs on the workspace before the edit
// and what was already there is let through.

import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core"

import { previewFontCss, previewSystemFontCss } from "@app/shared/app-project/fonts"
import { DEVICES, deviceMetrics, type DeviceProfile } from "@app/shared/preview/devices"
import { BRIDGE_TAG, type FrameMessage, type HostMessage } from "@app/shared/preview/protocol"
import { TAB_BAR_PATH } from "@app/shared/manifest/tab-bar"
import type { Diagnostic, GateResult, Workspace } from "@app/shared/verify/types"
import { getImageKitConfig } from "../../imagekit"
import { withPackageModules } from "../../packages/packages.service"
import { activeTheme, compileWorkspace, gateModel, handleHttp, handleRpc, makeSnapshot, pathnameOf, readsParams, sampleIds, screensToCheck, type Snapshot } from "./render-host"
import { RUNTIME_JS_PATH } from "./render"
import { MEASURE_SCRIPT } from "./responsive-measure"
import { createLimiter } from "../../limiter"
import { idleRelease } from "../../idle-release"
import { gateConcurrency } from "./concurrency"
import { noteSpan, traceSpan, traceSync } from "../../tracing/context"

// Narrowest first, so a problem is reported at the smallest phone it shows on. There is no plain iPhone 16: the
// large-text one is the same phone with the same insets and bigger text, so it finds everything the plain one would,
// and keeping both let the time budget run out before the large-text pass, which is where text wraps and clips.
const PROFILES = [
  { device: "android-small", largeText: false },
  { device: "iphone-se", largeText: false },
  { device: "iphone-16", largeText: true },
].map((p) => ({ ...p, profile: DEVICES.find((d) => d.id === p.device) ?? DEVICES[0] }))

const PAGE_URL = "http://verify.invalid/"
const PAGE_HTML = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="root"></div></body></html>`
// The same page with the icon font and the app's fonts, for a screenshot someone (or a model) looks at: layout checks don't need them, a picture does.
const FONT_BASE = "http://verify.invalid/preview"
const PAGE_HTML_WITH_FONTS = PAGE_HTML.replace("</head>", `<style>@font-face{font-family:Ionicons;src:url(${FONT_BASE}/Ionicons.ttf) format("truetype");font-display:block}${previewFontCss(`${FONT_BASE}/fonts`)}${previewSystemFontCss(`${FONT_BASE}/fonts`)}</style></head>`)
const BUDGET_MS = Number(process.env.RESPONSIVE_BUDGET_MS) || 8000
const READY_TIMEOUT_MS = 5000
const SETTLE_MS = 150
const MOUNT_TIMEOUT_MS = 3000
const BASE_CACHE_SIZE = 30

export type Issue = { code: "overflow" | "clipped" | "under_bar" | "overlap" | "broken_word" | "under_fab" | "tab_bar"; text: string; other?: string | null; eid: string | null; amount: number; axis?: "x" | "y"; profile: string; largeText: boolean; screen: string }

/** Off in tests (they must not depend on a browser) and wherever RESPONSIVE_GATE=off. */
export const responsiveEnabled = () => process.env.RESPONSIVE_GATE !== "off" && !(process.env.NODE_ENV === "test" && process.env.RESPONSIVE_GATE !== "on")

// ---------------------------------------------------------------- browser

let browserPromise: Promise<Browser | null> | null = null
let retryAfter = 0

async function launch(): Promise<Browser | null> {
  const executablePath = process.env.CHROMIUM_PATH
  // CHROMIUM_PATH wins; otherwise Playwright's own Chromium, then an installed Chrome (what a developer machine has).
  const attempts = executablePath ? [{ executablePath }] : [{}, { channel: "chrome" as const }]
  for (const options of attempts) {
    try {
      return await chromium.launch({ headless: true, ...options })
    } catch {
      // Try the next way of finding a browser.
    }
  }
  return null
}

// Chromium holds about 0.3 GB once it has drawn a few phones. With no page open and no one asking for it this long, it
// is closed; the next check launches it again (about a second).
const BROWSER_IDLE_MS = 5 * 60 * 1000
const browserIdle = idleRelease(BROWSER_IDLE_MS, () => {
  const p = browserPromise
  void p?.then((b) => {
    if (!b || b.contexts().length || browserPromise !== p) return
    browserPromise = null
    void b.close().catch(() => {})
  })
})

export function getBrowser(): Promise<Browser | null> {
  if (Date.now() < retryAfter) return Promise.resolve(null)
  browserIdle.touch()
  if (browserPromise) return browserPromise
  const p: Promise<Browser | null> = traceSpan("browser", "launch Chromium", launch).then((b) => {
    if (!b) {
      if (browserPromise === p) browserPromise = null
      retryAfter = Date.now() + 60_000
      return null
    }
    b.on("disconnected", () => {
      if (browserPromise === p) browserPromise = null
    })
    return b
  })
  browserPromise = p
  return p
}

// ---------------------------------------------------------------- one phone, one workspace

let runtimeJs: string | undefined

async function post(page: Page, msg: HostMessage) {
  // Written as a call, not a function: a string that is only a function is never run.
  await page.evaluate(`window.dispatchEvent(new MessageEvent("message", { data: ${JSON.stringify({ ...msg, __app: BRIDGE_TAG })}, source: window }))`).catch(() => {})
}

/** An alert or action sheet the app raised, drawn by the host on a real preview; it waits until a button is chosen. */
export type Dialog = { text: string[]; buttons: { text: string; cancel: boolean }[]; choose: (index: number) => void }
export type Phone = {
  page: Page
  context: BrowserContext
  snap: Snapshot
  seed: Snapshot
  reset: (route: string) => Promise<void>
  /** Draws the app as another phone in the same page, from its seed data again: loading the bundle anew for each size cost about 0.6 s of CPU (measured 2026-12-26). */
  switchDevice: (profile: DeviceProfile, largeText: boolean) => Promise<void>
  dialog: { open: Dialog | null }
  visited: string[]
}

/** The preview bundle running the workspace's app in a fresh Chromium context sized like `profile`, ready for a route. Close `context` when done. */
/** asSeen: also load the icon font, the app's fonts and the app's photos (from the platform's own image CDN only), so a screenshot looks like the phone. */
export function openPhone(browser: Browser, ws: Workspace, profile: DeviceProfile, largeText: boolean, asSeen = false): Promise<Phone> {
  return traceSpan("browser", "open app in Chromium", () => openPage(browser, ws, profile, largeText, asSeen), { device: profile.id, width: profile.width, height: profile.height, largeText })
}

async function openPage(browser: Browser, ws: Workspace, profile: DeviceProfile, largeText: boolean, asSeen: boolean): Promise<Phone> {
  runtimeJs ??= readFileSync(RUNTIME_JS_PATH, "utf8")
  const withModules = await withPackageModules(ws)
  const modules = traceSync("compile app", () => compileWorkspace(withModules))
  const theme = activeTheme(ws)
  const seed = makeSnapshot(ws)
  const model = gateModel(ws)
  const context = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, serviceWorkers: "block" })
  // The idle clock starts again from the last page closed, so a long user flow can't leave the browser open for good.
  context.on("close", () => browserIdle.touch())
  try {
    // Nothing leaves the page: a screen's remote photos simply stay empty, as in the render gate. The page itself is
    // served from a made-up address, since an init script only runs on a real navigation.
    const previewDir = path.dirname(RUNTIME_JS_PATH)
    const photos = getImageKitConfig().urlEndpoint + "/"
    // Routes don't cover sockets: a live app would listen to its owner's real backend. Handled, and never connected.
    await context.routeWebSocket(/.*/, () => {})
    await context.route("**/*", async (r) => {
      const raw = r.request().url()
      const url = new URL(raw)
      if (raw === PAGE_URL) return r.fulfill({ contentType: "text/html", body: asSeen ? PAGE_HTML_WITH_FONTS : PAGE_HTML })
      // Only the preview's own font files; a missing one is simply a missing font.
      if (asSeen && url.hostname === "verify.invalid" && url.pathname.startsWith("/preview/")) return r.fulfill({ path: path.join(previewDir, url.pathname.slice("/preview/".length)) }).catch(() => r.abort())
      // Photos are read from the platform's CDN only (GET, no body): a screen's code still can't reach anything else.
      if (asSeen && r.request().method() === "GET" && raw.startsWith(photos)) return r.continue()
      return r.abort()
    })
    const page = await context.newPage()
    const snap: Snapshot = { collections: structuredClone(seed.collections), settings: { ...seed.settings }, user: seed.user }
    const pushData = () => post(page, { kind: "data", data: { collections: snap.collections, settings: snap.settings, user: snap.user, signedIn: !!snap.user } })

    // Unanswered by the gates (the app just waits, as it would on a phone nobody touches); user flows answer it.
    const dialog: Phone["dialog"] = { open: null }
    // Every pathname the app shows, in order, so a user flow knows which screens it went through.
    const visited: string[] = []
    let ready!: () => void
    const readyP = new Promise<void>((r) => (ready = r))
    await page.exposeFunction("__toHost", (m: FrameMessage) => {
      if (m.kind === "ready") return ready()
      if (m.kind === "route") return void visited.push(m.pathname)
      if (m.kind !== "rpc") return
      const answer = (result: unknown) => void post(page, { kind: "rpc-result", id: m.id, result })
      if (m.method === "ui.alert" || m.method === "ui.actionSheet") return void (dialog.open = toDialog(m.method, m.args, answer))
      const run = m.method === "http" ? handleHttp(snap, model, m.args) : Promise.resolve().then(() => handleRpc(snap, m.method, m.args))
      run.then(
        (result) => {
          void post(page, { kind: "rpc-result", id: m.id, result: result ?? null })
          if (/^(db\.|kv\.)/.test(m.method)) void pushData()
        },
        (e) => void post(page, { kind: "rpc-result", id: m.id, result: null, error: e instanceof Error ? e.message : String(e) })
      )
    })
    const cfg = { mode: "interactive", route: "/", platform: profile.platform, appName: "Verify", device: deviceMetrics(profile, largeText), everyRole: true }
    await page.addInitScript(
      `window.__PREVIEW_CFG__ = ${JSON.stringify(cfg)}; window.addEventListener("message", (e) => { const m = e.data; if (m && m.__app === ${JSON.stringify(BRIDGE_TAG)} && (m.kind === "rpc" || m.kind === "ready" || m.kind === "route")) window.__toHost(m) })`
    )
    await traceSpan("browser", "load preview bundle", async () => {
      await page.goto(PAGE_URL)
      await page.addScriptTag({ content: runtimeJs })
      await Promise.race([readyP, new Promise((_, reject) => setTimeout(() => reject(new Error("The preview bundle never reported ready.")), READY_TIMEOUT_MS))])
    })

    await post(page, { kind: "modules", modules, planned: [] })
    await post(page, { kind: "theme", theme, themes: [theme] })
    await pushData()
    const reset = async (route: string) => {
      dialog.open = null
      visited.length = 0
      await post(page, { kind: "reset", route })
      await page.waitForSelector('[data-testid="pv-screen-body"]', { timeout: MOUNT_TIMEOUT_MS }).catch(() => {})
    }
    const switchDevice = async (next: DeviceProfile, nextLargeText: boolean) => {
      await page.setViewportSize({ width: next.width, height: next.height })
      await post(page, { kind: "device", platform: next.platform, device: deviceMetrics(next, nextLargeText) })
      Object.assign(snap, { collections: structuredClone(seed.collections), settings: { ...seed.settings }, user: seed.user })
      await pushData()
    }
    return { page, context, snap, seed, dialog, visited, reset, switchDevice }
  } catch (e) {
    await context.close().catch(() => {})
    throw e
  }
}

function toDialog(method: string, args: Record<string, unknown>, answer: (index: number) => void): Dialog {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? [v] : [])
  if (method === "ui.alert") {
    const buttons = (args.buttons as { text: string; style: string }[]).map((b) => ({ text: b.text, cancel: b.style === "cancel" }))
    return { text: [...str(args.title), ...str(args.message)], buttons, choose: answer }
  }
  const options = (args.options as string[] | undefined) ?? []
  return { text: [...str(args.title), ...str(args.message)], buttons: options.map((text, i) => ({ text, cancel: i === args.cancelButtonIndex })), choose: answer }
}

async function audit(browser: Browser, ws: Workspace, changed: string[] | undefined, deadline: number): Promise<{ issues: Issue[]; skipped: boolean }> {
  const screens = screensToCheck(ws, changed).sort()
  const issues: Issue[] = []
  if (!screens.length) return { issues, skipped: false }

  // One page for every phone size; a size that fails closes it and the next opens a fresh one.
  const open: { phone?: Phone } = {}
  try {
    for (const { profile, largeText } of PROFILES) {
      if (Date.now() > deadline) return { issues, skipped: true }
      const name = `${profile.width}pt-wide ${profile.platform === "ios" ? "iPhone" : "Android phone"}${largeText ? " at a large text size" : ""}`
      const measure = async (phone: Phone, screen: string) => {
        const { page, seed } = phone
        const code = ws.files[screen] ?? ""
        const id = readsParams(code) ? sampleIds(seed.collections, code)[0] : undefined
        // The first mount compiles and evaluates the whole app; a screen that renders nothing is the render gate's to report.
        await phone.reset(pathnameOf(screen) + (id ? `?id=${encodeURIComponent(id)}` : ""))
        await page.waitForTimeout(SETTLE_MS)
        const found = (await page.evaluate(`(${MEASURE_SCRIPT})(${JSON.stringify({ width: profile.width, height: profile.height, top: profile.insets.top, bottom: profile.insets.bottom })})`)) as { issues: Omit<Issue, "profile" | "largeText" | "screen">[] }
        // The tab bar is the same over every screen: filed under itself, so a bad tab is reported once.
        for (const i of found.issues) issues.push({ ...i, profile: name, largeText, screen: i.code === "tab_bar" ? TAB_BAR_PATH : screen })
        return found.issues
      }
      try {
        const late = await traceSpan("browser", `check on ${name}`, async () => {
          if (open.phone) await open.phone.switchDevice(profile, largeText)
          else open.phone = await openPhone(browser, ws, profile, largeText)
          const phone = open.phone
          for (const screen of screens) {
            if (Date.now() > deadline) return true
            await traceSpan("browser", `measure ${screen}`, async (span) => span.set({ output: await measure(phone, screen) }))
          }
          return false
        })
        if (late) return { issues, skipped: true }
      } catch {
        // A phone that can't be audited (the bundle failed to load, the page crashed) is skipped; the render gate reports broken screens.
        await open.phone?.context.close().catch(() => {})
        open.phone = undefined
      }
    }
  } finally {
    await open.phone?.context.close().catch(() => {})
  }
  return { issues, skipped: false }
}

// ---------------------------------------------------------------- the gate

/**
 * A few points shaved off a text, and only at the large text size: worth saying, not worth losing the screen. "12:30 PM"
 * cut by 5pt once used up all four attempts.
 */
const MINOR_CLIP_PT = 6
export const isMinor = (i: Pick<Issue, "code" | "amount" | "largeText">) => i.code === "clipped" && i.largeText && i.amount <= MINOR_CLIP_PT

const signature = (i: Issue) => `${i.code}|${i.screen}|${i.text}`

/** The files a layout depends on: a change anywhere else (data, assets) cannot move it. */
const layoutKey = (ws: Workspace) => {
  const h = createHash("sha1")
  for (const p of Object.keys(ws.files).sort()) if (/^(app|components|kit|theme)\//.test(p)) h.update(p).update(ws.files[p])
  return h.digest("hex")
}
const baseCache = new Map<string, Set<string>>()

const describe = (i: Issue): string => {
  const what = `"${i.text}"`
  if (i.code === "overflow") return `On a ${i.profile}, ${what} runs ${i.amount}pt past the edge of the screen. Size it from useLayout() or let it shrink (flex: 1, flexShrink: 1, numberOfLines) instead of a fixed width.`
  if (i.code === "clipped" && i.axis === "x")
    return `On a ${i.profile}, ${what} is cut off on the side by ${i.amount}pt: its box is too narrow for the text. Don't give the box a fixed width (use minWidth, or let it grow), or put the text on its own line; numberOfLines={1} only adds an ellipsis.`
  if (i.code === "clipped") return `On a ${i.profile}, ${what} is cut off by ${i.amount}pt: its box is too small for the text. Give the box room (minHeight and padding, not a fixed height) or limit the text with numberOfLines.`
  if (i.code === "overlap") return `On a ${i.profile}, ${what} is ${i.amount}% hidden behind "${i.other ?? "another box"}". Lay the two out one after the other in a column (gap or margin, not a negative margin or absolute position), and do not show the same title twice.`
  if (i.code === "under_fab") return `On a ${i.profile}, ${what} is ${i.amount}% under the floating action button, so a tap there hits the button instead. When rows carry their own control on the right (a check, a toggle, a Settle button), drop the fab and put the add action in the header as an IconButton, or move the row's control to its left side.`
  if (i.code === "tab_bar") return `On a ${i.profile}, the tab ${what} ${i.other}. Every tab must be whole, uncovered and at least 44x44, above the bottom inset from useSafeAreaInsets(): let tabs share the width (flex: 1, minWidth: 0), and shorten or drop the labels if they don't fit.`
  if (i.code === "broken_word") return `On a ${i.profile}, the word "${i.text}" breaks across two lines: its box is too narrow. Give it more width (stack the items, let the row wrap, or use flex: 1 with minWidth) or shrink the text with adjustsFontSizeToFit.`
  return `On a ${i.profile}, ${what} sits ${i.amount}pt inside the status bar or home indicator area. Screen and ListScreen clear the safe areas; put it inside one, or add the inset from useSafeAreaInsets().`
}

/** Every problem on every screen at every phone profile, with no budget and no deduping: the eval's baseline, not a build verdict. Null when there is no browser. */
export async function measureResponsive(ws: Workspace): Promise<{ issues: Issue[]; skipped: boolean } | null> {
  const browser = await getBrowser()
  return browser ? audit(browser, ws, undefined, Date.now() + 10 * 60_000) : null
}

// Each check opens its own browser context in the one shared browser, so several can run at once. User flows share
// these slots, so a build's flows and other projects' checks never open more pages than the box was sized for.
export const phoneSlot = createLimiter(gateConcurrency())

export function responsiveGate(ws: Workspace, changed?: string[], _key?: string, base?: Workspace): Promise<GateResult> {
  const asked = Date.now()
  return phoneSlot(() => {
    noteSpan({ queueMs: Date.now() - asked })
    return check(ws, changed, base)
  })
}

async function check(ws: Workspace, changed: string[] | undefined, base: Workspace | undefined): Promise<GateResult> {
  const t0 = performance.now()
  const result = (diagnostics: Diagnostic[]): GateResult => ({ gate: "responsive", ok: !diagnostics.some((d) => d.severity === "error"), ms: performance.now() - t0, diagnostics })
  const skip = (message: string) => result([{ gate: "responsive", code: "responsive_skipped", severity: "warning", message }])

  if (!responsiveEnabled() || !screensToCheck(ws, changed).length) return result([])
  const browser = await getBrowser()
  if (!browser) return skip("No browser is available to check the layout at other phone sizes, so it was not checked.")

  const deadline = Date.now() + BUDGET_MS
  const now = await audit(browser, ws, changed, deadline)
  if (now.skipped) noteSpan({ attrs: { stoppedEarly: `ran past its ${BUDGET_MS} ms budget` } })
  let found = now.issues
  if (found.length && base) {
    const key = layoutKey(base)
    let before = baseCache.get(key)
    if (!before) {
      before = new Set((await traceSpan("step", "measure the version before", () => audit(browser, base, changed, deadline + BUDGET_MS))).issues.map(signature))
      baseCache.set(key, before)
      if (baseCache.size > BASE_CACHE_SIZE) baseCache.delete(baseCache.keys().next().value as string)
    }
    found = found.filter((i) => !before.has(signature(i)))
  }

  // One report per problem, at the narrowest phone it shows on.
  const seen = new Set<string>()
  const diagnostics: Diagnostic[] = []
  // The ones that block go first, so a text also cut off at the normal size isn't reported as the minor case.
  for (const i of [...found.filter((x) => !isMinor(x)), ...found.filter(isMinor)]) {
    if (seen.has(signature(i))) continue
    seen.add(signature(i))
    const [file, line] = (i.eid ?? "").split(":")
    diagnostics.push({ gate: "responsive", code: `responsive_${i.code}`, severity: isMinor(i) ? "warning" : "error", file: file || i.screen, line: Number(line) || undefined, message: describe(i) })
  }
  if (now.skipped) diagnostics.push({ gate: "responsive", code: "responsive_skipped", severity: "warning", message: "The layout check ran out of time, so not every phone size or screen was checked." })
  return result(diagnostics)
}
