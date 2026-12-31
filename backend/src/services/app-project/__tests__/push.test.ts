import { describe, expect, it, vi } from "vitest"
import { BACKEND_CALLS_MODULE, NO_BACKEND_FEATURES, providerInfo, type BackendFeatures } from "@app/shared/app-backend/providers"
import { NOTIFICATIONS_PATH, PUSH_MODULE, PUSH_PATH } from "@app/shared/app-project/notifications"
import { compileForPreview } from "@app/shared/app-project/project"
import { needsTendrilApp, pruneProject } from "@app/shared/app-project/prune"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import type { AppPlan } from "@app/shared/agent/types"
import { compileManifest } from "@app/shared/manifest/compile"
import { syncManifest } from "@app/shared/manifest/migrate"
import { supabaseClient } from "@/lib/app-backend/supabase/client"
import { dataLayerFiles } from "@/lib/app-project/data-layer"
import { PLATFORM_KIT_FILES } from "@/lib/app-project/platform-kits"
import { PUSH_SOURCE } from "@/lib/app-project/push"
import { platformFiles } from "@/lib/app-project/templates"
import { typecheckGate } from "@/lib/verify/gates/typecheck"

type Options = { rpc: (name: string, args: Record<string, string | null>) => Promise<unknown>; onSaved: (listener: () => void) => () => void; open: Record<string, (id: string) => void>; live: string[] }

/** The module's own code over a fake phone: effects run as soon as they're declared, so calling the hook is one render. */
function phone({ path = "/feed", expoProject = "expo-1" as string | null, status = "granted", store = new Map<string, string>() } = {}) {
  const calls: string[] = []
  const opened: string[] = []
  const state = { path, params: {} as Record<string, string>, showing: async (_: unknown): Promise<{ shouldShowBanner: boolean }> => ({ shouldShowBanner: true }), status, asked: 0, offline: false, saved: () => {}, tap: (_: unknown) => {} }
  const modules: Record<string, unknown> = {
    react: { useEffect: (fn: () => unknown) => void fn(), useRef: (current: unknown) => ({ current }) },
    "react-native": { Platform: { OS: "android" } },
    "expo-router": { usePathname: () => state.path, useGlobalSearchParams: () => state.params },
    "expo-constants": { __esModule: true, default: { expoConfig: { slug: "photos", extra: { deviceProject: "proj-1", eas: { projectId: expoProject ?? undefined } } } } },
    "@react-native-async-storage/async-storage": { __esModule: true, default: { getItem: async (k: string) => store.get(k) ?? null, setItem: async (k: string, v: string) => void store.set(k, v), removeItem: async (k: string) => void store.delete(k) } },
    "expo-notifications": {
      setNotificationHandler: (h: { handleNotification: typeof state.showing }) => void (state.showing = h.handleNotification),
      getExpoPushTokenAsync: async () => ({ data: "ExponentPushToken[me]" }),
      getLastNotificationResponseAsync: async () => null,
      addNotificationResponseReceivedListener: (listener: (r: unknown) => void) => ((state.tap = listener), { remove() {} }),
    },
    "@/notifications": { useForegroundCount: () => 0, useNotificationPermission: () => ({ status: state.status, request: async () => void state.asked++ }) },
  }
  const exports = {} as { usePush: (user: string | null | undefined, options: Options) => void }
  new Function("require", "module", "exports", "React", compileForPreview(PUSH_PATH, PUSH_SOURCE))((name: string) => modules[name], { exports }, exports, null)
  const options: Options = {
    rpc: async (name, args) => {
      if (state.offline) throw new Error("offline")
      calls.push([name, ...Object.values(args)].join(" "))
    },
    onSaved: (listener) => ((state.saved = listener), () => {}),
    open: { "photo-detail": (id) => opened.push(id), conversation: (id) => opened.push(id) },
    live: ["conversation"],
  }
  const render = async (user: string | null | undefined) => {
    exports.usePush(user, options)
    await new Promise((r) => setTimeout(r, 5))
  }
  return { state, calls, opened, store, render }
}

const REGISTER = "app_push_register ExponentPushToken[me] android expo-1 proj-1"
const UNREGISTER = "app_push_unregister ExponentPushToken[me]"

describe("usePush", () => {
  it("links the phone to whoever signs in, once, and unlinks it at sign-out", async () => {
    const p = phone()
    await p.render(undefined)
    expect(p.calls).toEqual([])
    await p.render("alice")
    await p.render("alice")
    await p.render(null)
    await p.render("bob")
    expect(p.calls).toEqual([REGISTER, UNREGISTER, REGISTER])
  })

  it("finishes a sign-out that had no connection the next time the app runs", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const p = phone()
    await p.render("alice")
    p.state.offline = true
    await p.render(null)
    const restarted = phone({ store: p.store })
    await restarted.render(null)
    await restarted.render(null)
    expect(restarted.calls).toEqual([UNREGISTER])
  })

  it("asks for permission after the person saved something, once, and registers nothing until allowed", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
    const p = phone({ status: "undetermined" })
    void p.render("alice")
    await vi.advanceTimersByTimeAsync(5000)
    expect(p.state.asked).toBe(0)
    p.state.saved()
    await vi.advanceTimersByTimeAsync(2000)
    p.state.saved()
    await vi.advanceTimersByTimeAsync(2000)
    vi.useRealTimers()
    expect(p.state.asked).toBe(1)
    expect(p.calls).toEqual([])
  })

  it("does nothing where there is no Expo project, as in the browser preview", async () => {
    const p = phone({ expoProject: null })
    await p.render("alice")
    await p.render(null)
    expect(p.calls).toEqual([])
  })

  it("shows no banner for a chat that is on the screen, and one for everything else", async () => {
    const p = phone()
    const shows = async (opens: string, id: string, project = "proj-1") => (await p.state.showing({ request: { content: { data: { project, opens, id } } } })).shouldShowBanner
    p.state.path = "/conversation"
    p.state.params = { id: "g1" }
    await p.render("alice")
    expect(await shows("conversation", "g1")).toBe(false)
    expect(await shows("conversation", "g2")).toBe(true)
    expect(await shows("conversation", "g1", "proj-2")).toBe(true)
    p.state.path = "/photo-detail"
    await p.render("alice")
    expect(await shows("photo-detail", "g1")).toBe(true)
    expect(await shows("conversation", "g1")).toBe(true)
  })

  it("opens a tapped push once, if it is this project's and names a screen the app's rules open", async () => {
    const p = phone()
    await p.render("alice")
    const tap = (identifier: string, data: object) => p.state.tap({ notification: { date: 1, request: { identifier, content: { data } } } })
    tap("a", { project: "proj-1", opens: "photo-detail", id: "7" })
    tap("a", { project: "proj-1", opens: "photo-detail", id: "7" })
    tap("b", { project: "proj-2", opens: "photo-detail", id: "8" })
    tap("c", { project: "proj-1", opens: "constructor", id: "9" })
    tap("d", { group: "habits", id: "1" })
    expect(p.opened).toEqual(["7"])
  })

  it("opens a tap again in a preview that reloads right after it, but not once that moment has passed", async () => {
    const p = phone()
    await p.render("alice")
    p.state.tap({ notification: { date: 1, request: { identifier: "a", content: { data: { project: "proj-1", opens: "photo-detail", id: "7" } } } } })
    await new Promise((r) => setTimeout(r, 5))
    const reloaded = phone({ store: p.store })
    await reloaded.render("alice")
    expect(reloaded.opened).toEqual(["7"])
    p.store.set("proj-1:push-token:tap", JSON.stringify({ tap: "b", screen: "photo-detail", id: "8", at: Date.now() - 60_000 }))
    const later = phone({ store: p.store })
    await later.render("alice")
    expect(later.opened).toEqual([])
  })

  it("holds a tap until the app has left its first route, whose redirect would replace the screen", async () => {
    const p = phone({ path: "/" })
    await p.render("alice")
    p.state.tap({ notification: { date: 1, request: { identifier: "a", content: { data: { project: "proj-1", opens: "photo-detail", id: "7" } } } } })
    expect(p.opened).toEqual([])
    p.state.path = "/feed"
    await p.render("alice")
    await p.render("alice")
    expect(p.opened).toEqual(["7"])
  })
})

describe("an app with notify rules", () => {
  const screen = (id: string, navigatesTo: string[] = []) => ({ id, name: id, purpose: id, keyElements: [], navigatesTo, presentation: "stack" as const })
  const plan: AppPlan = {
    appName: "Photos",
    summary: "",
    targetUsers: "",
    coreFeatures: [],
    navigation: "",
    design: { style: "Clean", primaryColor: "#4f46e5", accentColor: "#f59e0b", backgroundColor: "#f6f7f9", surfaceColor: "#ffffff", textColor: "#111111", cornerRadius: "soft", typography: "System" },
    screens: [screen("feed", ["photo-detail"]), screen("sign-in"), screen("photo-detail")],
  }
  const data = normalizeDataModel(
    {
      collections: [
        { name: "photos", access: "shared", fields: [{ name: "caption", type: "string" }] },
        {
          name: "likes",
          access: "shared",
          fields: [{ name: "photo", type: "relation", to: "photos" }],
          notify: [
            { on: "create", to: ["photo.ownerId"], title: "{actor} liked your photo", opens: "photo-detail", openId: "photo" },
            { on: "create", to: ["photo.ownerId"], title: "New like", opens: "feed" },
          ],
        },
      ],
    },
    "h"
  )
  const client = supabaseClient("")
  const base = {
    ...platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, data),
    ...PLATFORM_KIT_FILES,
    ...client.files({ appSlug: "photos", config: client.nowhere }),
    ...dataLayerFiles(data, client, "photos"),
    ...Object.fromEntries(plan.screens.map((s) => [`app/${s.id}.tsx`, "export default function S() {\n  return null\n}\n"])),
  }
  const manifest = syncManifest({ v: 2, screens: [], backend: { provider: "local" }, data }, plan)
  const app = (queryClientModule: string | undefined, features?: BackendFeatures) => ({ ...base, ...compileManifest(manifest, { files: base, queryClientModule, features }) })

  it("registers the phone from its root layout, which type-checks, and needs the Tendril app", async () => {
    const files = app(client.queryClientModule, providerInfo("supabase").features)
    expect(files["app/_layout.tsx"]).toContain(`from "${BACKEND_CALLS_MODULE}"`)
    expect(files["app/_layout.tsx"]).toContain('"photo-detail": (id) => go("photo-detail", { id })')
    expect(files["app/_layout.tsx"]).toContain('"feed": () => go("feed")')
    expect(files["app/_layout.tsx"]).toContain("live: []")
    expect((await typecheckGate({ files }, undefined, "push-layout-test")).diagnostics.filter((d) => d.severity === "error")).toEqual([])
    expect(needsTendrilApp(files)).toBe(true)
    expect(Object.keys(pruneProject(files))).toEqual(expect.arrayContaining([NOTIFICATIONS_PATH, PUSH_PATH]))
  }, 30_000)

  it("names the screens that show a push's news by themselves, unless something else is told there too", () => {
    const live = { ...manifest, collections: { ...manifest.collections, likes: { ...manifest.collections.likes, live: true as const } } }
    const layout = (m: typeof manifest) => compileManifest(m, { files: base, queryClientModule: client.queryClientModule, features: providerInfo("supabase").features })["app/_layout.tsx"]
    expect(layout(live)).toContain('live: ["feed","photo-detail"]')
    const comments = { ...manifest.collections.likes, label: "Comments", notify: manifest.collections.likes.notify!.slice(0, 1) }
    expect(layout({ ...live, collections: { ...live.collections, comments } })).toContain('live: ["feed"]')
  })

  it("registers the phone for scheduled pushes alone", () => {
    const { notify: _notify, ...likes } = manifest.collections.likes
    const schedule = [{ at: { field: "createdAt", minutes: 60 }, notify: { to: ["photo.ownerId"], title: "Your photo was liked", opens: "photo-detail", openId: "photo" } }]
    const scheduled = { ...manifest, collections: { ...manifest.collections, likes: { ...likes, schedule } } }
    const files = compileManifest(scheduled, { files: base, queryClientModule: client.queryClientModule, features: providerInfo("supabase").features })
    expect(files["app/_layout.tsx"]).toContain('"photo-detail": (id) => go("photo-detail", { id })')
  })

  it("has none of it while its backend doesn't send pushes", () => {
    expect(app(client.queryClientModule, NO_BACKEND_FEATURES)["app/_layout.tsx"]).not.toContain(PUSH_MODULE)
  })

  it("has none of it until it is connected", () => {
    const files = app(undefined)
    expect(files["app/_layout.tsx"]).not.toContain(PUSH_MODULE)
    expect(needsTendrilApp(files)).toBe(false)
    expect(pruneProject(files)[PUSH_PATH]).toBeUndefined()
  })
})
