// Opens a workspace's screen in the real preview runtime (the bundle the browser preview and the layout gate run) in
// Chromium, as an iOS or an Android phone, for the dev scripts that look at it (preview-shot, shim-coverage).
import path from "node:path"
import { chromium, type Browser, type Page } from "playwright-core"

import { previewFontCss, previewSystemFontCss } from "@app/shared/app-project/fonts"
import { DEVICES, deviceMetrics, type DeviceProfile } from "@app/shared/preview/devices"
import { BRIDGE_TAG, type FrameMessage, type HostMessage } from "@app/shared/preview/protocol"
import { screenPath } from "@app/shared/app-project/project"
import { compileManifest } from "@app/shared/manifest/compile"
import type { AppManifest } from "@app/shared/manifest/schema"
import type { Workspace } from "@app/shared/verify/types"
import { baseWorkspace } from "../src/services/app-project/__tests__/test-workspace"
import { RUNTIME_JS_PATH } from "../src/services/verify/gates/render"
import { activeTheme, compileWorkspace, makeSnapshot, pathnameOf } from "../src/services/verify/gates/render-host"

const ORIGIN = "http://verify.invalid"
const PREVIEW_DIR = path.dirname(RUNTIME_JS_PATH)
const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>@font-face{font-family:Ionicons;src:url(${ORIGIN}/preview/Ionicons.ttf) format("truetype");font-display:block}${previewFontCss(`${ORIGIN}/preview/fonts`)}${previewSystemFontCss(`${ORIGIN}/preview/fonts`)}</style></head><body style="margin:0"><div id="root"></div></body></html>`

const post = (page: Page, msg: HostMessage) =>
  page.evaluate(`window.dispatchEvent(new MessageEvent("message", { data: ${JSON.stringify({ ...msg, __app: BRIDGE_TAG })}, source: window }))`)

const TABS: AppManifest = {
  schemaVersion: 1,
  app: { name: "Shot", slug: "shot" },
  screens: { home: { title: "Today", presentation: "tab", icon: "home-outline" }, profile: { title: "Profile", presentation: "tab", icon: "person-outline" } },
  navigation: { tabs: ["home", "profile"], initial: "home" },
  collections: {},
  allowedPackages: ["react", "react-native"],
}

/** The screen alone at app/home.tsx, or (--tabs) as the first of two tabs with the compiled tab layout around it. */
export function screenWorkspace(code: string, tabs: boolean) {
  const ws = baseWorkspace(code)
  if (!tabs) return { ws, screen: "app/home.tsx" }
  const screen = screenPath({ id: "home", presentation: "tab" })
  const files = { ...ws.files, ...compileManifest(TABS), [screen]: code, [screenPath({ id: "profile", presentation: "tab" })]: "export default function Profile() { return null }" }
  delete files["app/home.tsx"]
  return { ws: { ...ws, files, manifest: TABS }, screen }
}


export type PreviewPage = { page: Page; browser: Browser; profile: (typeof DEVICES)[number] }

/** The platform's usual phone (or `phone`), with the app mounted at `screen` (a project path such as app/home.tsx). Close `browser` when done. */
export async function openPreview(ws: Workspace, screen: string, platform: "ios" | "android", phone?: DeviceProfile): Promise<PreviewPage> {
  const profile = phone ?? DEVICES.find((d) => d.platform === platform) ?? DEVICES[0]
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: "chrome" as const }) })
  const context = await browser.newContext({ viewport: { width: profile.width, height: profile.height }, deviceScaleFactor: 2 })
  // Nothing leaves the machine: the page, the runtime's fonts and icons come from disk, everything else is refused.
  await context.route("**/*", async (r) => {
    const url = new URL(r.request().url())
    if (url.pathname === "/") return r.fulfill({ contentType: "text/html", body: html })
    if (url.hostname === "verify.invalid" && url.pathname.startsWith("/preview/")) return r.fulfill({ path: path.join(PREVIEW_DIR, url.pathname.slice("/preview/".length)) })
    return r.abort()
  })
  const page = await context.newPage()
  page.on("pageerror", (e) => console.error(`[${platform}] page error:`, e.message))
  const snap = makeSnapshot(ws)
  let ready!: () => void
  const readyP = new Promise<void>((r) => (ready = r))
  await page.exposeFunction("__toHost", (m: FrameMessage) => {
    if (m.kind === "ready") ready()
    if (m.kind === "rpc") void post(page, { kind: "rpc-result", id: m.id, result: null })
  })
  const cfg = { mode: "interactive", route: "/", platform, appName: "Shot", device: deviceMetrics(profile, false) }
  await page.addInitScript(`window.__PREVIEW_CFG__ = ${JSON.stringify(cfg)}; window.addEventListener("message", (e) => { const m = e.data; if (m && m.__app === ${JSON.stringify(BRIDGE_TAG)} && (m.kind === "rpc" || m.kind === "ready")) window.__toHost(m) })`)
  await page.goto(`${ORIGIN}/`)
  await page.addScriptTag({ path: RUNTIME_JS_PATH })
  await readyP
  const theme = activeTheme(ws)
  await post(page, { kind: "modules", modules: compileWorkspace(ws), planned: [] })
  await post(page, { kind: "theme", theme, themes: [theme] })
  await post(page, { kind: "data", data: { collections: snap.collections, settings: snap.settings, user: snap.user, signedIn: !!snap.user } })
  await post(page, { kind: "reset", route: pathnameOf(screen) })
  await page.waitForSelector('[data-testid="pv-screen-body"]', { timeout: 8000 })
  await page.evaluate("document.fonts.ready")
  await page.waitForTimeout(600)
  return { page, browser, profile }
}
