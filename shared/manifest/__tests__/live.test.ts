import { transformSync } from "esbuild"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NO_BACKEND_FEATURES } from "@app/shared/app-backend/providers"
import { compileManifest, dataFromManifest } from "@app/shared/manifest/compile"
import { LIVE_PATH } from "@app/shared/manifest/live"
import { validateManifest, type AppManifest } from "@app/shared/manifest/schema"
import { typeErrors } from "./type-check"

const app = (live: boolean, access: "shared" | "private" = "shared"): AppManifest => ({
  schemaVersion: 2,
  app: { name: "Chat", slug: "chat" },
  screens: { home: { title: "Home", presentation: "stack" } },
  navigation: { tabs: [], initial: "home" },
  collections: {
    rooms: { label: "Rooms", fields: { name: { type: "string" } }, seed: [], access: "shared", derived: { messageCount: { count: "messages.room" } } },
    messages: { label: "Messages", fields: { text: { type: "string" }, room: { type: "relation", to: "rooms" } }, seed: [], access, ...(live ? { live: true as const } : {}) },
  },
  allowedPackages: [],
})
const connected = { queryClientModule: "@/lib/client", features: { ...NO_BACKEND_FEATURES, live: true } }

describe("compiling live collections", () => {
  it("listens only in an app with something live on a backend that tells about changes", () => {
    const out = compileManifest(app(true), connected)
    expect(out["app/_layout.tsx"]).toContain("<LiveData />")
    expect(out[LIVE_PATH]).toContain('{"messages":["messages","rooms"]}')
    for (const other of [compileManifest(app(false), connected), compileManifest(app(true)), compileManifest(app(true), { ...connected, features: NO_BACKEND_FEATURES })]) {
      expect(other[LIVE_PATH]).toBeUndefined()
      expect(other["app/_layout.tsx"]).not.toContain("LiveData")
    }
  })

  it("waits for who is signed in when the app has accounts", () => {
    const layout = compileManifest(app(true), { ...connected, files: { "hooks/useAuth.ts": "" } })["app/_layout.tsx"]
    expect(layout).toContain("useLiveData(isLoading ? undefined : (user?.id ?? null))")
  })

  it("keeps live in the data model, and explains one that shows nothing", () => {
    expect(dataFromManifest(undefined, app(true)).collections.find((c) => c.name === "messages")?.live).toBe(true)
    expect(validateManifest(app(true)).manifest).toBeDefined()
    expect(validateManifest(app(true, "private")).diagnostics).toEqual([expect.objectContaining({ code: "live_rule" })])
  })
})

describe("lib/live.ts", () => {
  const source = compileManifest(app(true), connected)[LIVE_PATH]
  const invalidateQueries = vi.fn()
  const stop = vi.fn()
  let saving = 0
  let appState: (state: string) => void
  let watch: { onChange: (name: string) => void; onReady: () => void }[]

  function mount(who: string | null | undefined) {
    let cleanup: (() => void) | void
    const modules: Record<string, unknown> = {
      react: { useEffect: (run: () => (() => void) | void) => (cleanup = run()) },
      "react-native": { AppState: { currentState: "active", addEventListener: (_: string, fn: typeof appState) => ((appState = fn), { remove() {} }) } },
      "@/lib/backend-calls": { watchCollections: (_names: string[], onChange: (name: string) => void, onReady: () => void) => (watch.push({ onChange, onReady }), stop) },
      "@/lib/client": { queryClient: { invalidateQueries, isMutating: () => saving } },
    }
    const module = { exports: {} as { useLiveData: (who: string | null | undefined) => void } }
    new Function("require", "module", "exports", transformSync(source, { loader: "ts", format: "cjs" }).code)((s: string) => modules[s], module, module.exports)
    module.exports.useLiveData(who)
    return () => cleanup?.()
  }
  const read = () => invalidateQueries.mock.calls.map(([q]) => q.queryKey[0])

  beforeEach(() => {
    vi.useFakeTimers()
    invalidateQueries.mockClear()
    stop.mockClear()
    saving = 0
    watch = []
  })
  afterEach(() => void vi.useRealTimers())

  it("type-checks", () => {
    const stubs = `
declare module "react-native" { export const AppState: { currentState: string; addEventListener(type: "change", fn: (state: string) => void): { remove(): void } } }
declare module "@/lib/backend-calls" { export function watchCollections(names: string[], onChange: (name: string) => void, onReady: () => void): () => void }
declare module "@/lib/client" { export const queryClient: { isMutating(): number; invalidateQueries(q: { queryKey: string[] }): Promise<void> } }`
    expect(typeErrors({ name: "live", source }, `import { useLiveData } from "./lib/live"\nuseLiveData(null)\n`, stubs)).toEqual([])
  })

  it("reads what shows a changed record once, however many changes come together", () => {
    mount("ana")
    for (let i = 0; i < 5; i++) watch[0].onChange("messages")
    expect(read()).toEqual([])
    vi.advanceTimersByTime(300)
    expect(read()).toEqual(["messages", "rooms"])
  })

  it("waits for a save to finish", () => {
    mount("ana")
    saving = 1
    watch[0].onChange("messages")
    vi.advanceTimersByTime(1000)
    expect(read()).toEqual([])
    saving = 0
    vi.advanceTimersByTime(300)
    expect(read()).toEqual(["messages", "rooms"])
  })

  it("stops in the background, and catches up on what it missed", () => {
    mount("ana")
    appState("background")
    expect(stop).toHaveBeenCalledTimes(1)
    appState("active")
    watch[1].onReady()
    vi.advanceTimersByTime(300)
    expect(read()).toEqual(["messages", "rooms"])
  })

  it("listens for nobody until it knows who is signed in, and stops for good", () => {
    mount(undefined)
    expect(watch).toEqual([])
    const unmount = mount(null)
    watch[0].onChange("messages")
    unmount()
    vi.advanceTimersByTime(1000)
    expect(stop).toHaveBeenCalledTimes(1)
    expect(read()).toEqual([])
  })
})
