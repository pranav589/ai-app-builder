import { restClient } from "../../app-project/rest-client"
import { NO_BACKEND_FEATURES } from "@app/shared/app-backend/providers"
import { LIVE_PATH, liveSource } from "@app/shared/manifest/live"
import { supabaseClient } from "../../app-backend/supabase/client"
import { execFileSync, type ChildProcess } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { renderGate, spawnRenderWorker, warmRenderGate } from "@/lib/verify/gates/render"
import { BACKEND_ROOT } from "@/lib/verify/gates/backend-root"
import type { RenderReply } from "@/lib/verify/gates/render-worker"
import type { GateResult, Workspace } from "@app/shared/verify/types"
import { platformFiles } from "@/lib/app-project/templates"
import { fallbackThemes } from "@app/shared/app-runtime/theme"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import type { AppPlan } from "@app/shared/agent/types"
import { dataLayerFiles } from "@/lib/app-project/data-layer"
import { platformKitUpdates } from "@/lib/app-project/platform-kits"
import { compileManifest } from "@app/shared/manifest/compile"
import type { AppManifest } from "@app/shared/manifest/schema"

const plan: AppPlan = {
  appName: "Render Test App",
  summary: "A test app.",
  targetUsers: "Testers.",
  coreFeatures: ["Items"],
  navigation: "A single tab.",
  design: {
    style: "Clean",
    primaryColor: "#4f46e5",
    accentColor: "#f59e0b",
    backgroundColor: "#f6f7f9",
    surfaceColor: "#ffffff",
    textColor: "#111111",
    cornerRadius: "soft",
    typography: "System",
  },
  screens: [{ id: "home", name: "Home", purpose: "Show items", keyElements: [], navigatesTo: [], presentation: "tab" }],
}

const data = normalizeDataModel(
  {
    collections: [{ name: "items", label: "Items", fields: [{ name: "title", type: "string" }], seed: [{ id: "i1", title: "First", createdAt: "2026-01-01" }] }],
    settings: {},
    user: { name: "Alex", email: "alex@example.com" },
  },
  "test-hash"
)

function baseWorkspace(screenCode: string, screenPath = "app/home.tsx"): Workspace {
  const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, data)
  return { files: { ...files, [screenPath]: screenCode } }
}

describe("renderGate", () => {
  it("passes a valid screen", async () => {
    const code = `import { View, Text } from "react-native"
export default function Home() {
  return (
    <View>
      <Text>Hello</Text>
    </View>
  )
}
`
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(true)
  }, 15000)

  // A hook the platform wrote with `toggle: (class: string)` was left out of the app, so the AI was told
  // "Cannot find @/hooks/useBookings" about a file that was there, and rewrote it.
  it("names the real problem when a file the change didn't touch doesn't compile", async () => {
    const ws = baseWorkspace(`import { Text } from "react-native"
import { useBookings } from "@/hooks/useBookings"
export default function Home() {
  return <Text>{useBookings().length}</Text>
}
`)
    ws.files["hooks/useBookings.ts"] = "export function useBookings() {\n  return { toggle: (class: string) => class }\n}\n"
    const r = await renderGate(ws, ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics[0].message).toContain("hooks/useBookings.ts is broken")
    expect(r.diagnostics.map((d) => d.message).join()).not.toContain("Cannot find")
  }, 15000)

  // Regression: react-native-web's Animated referenced a bare `global`, which
  // esbuild's platform:"browser" bundle (scripts/build-preview.mjs) doesn't
  // define -- any screen using Animated.timing threw "global is not defined"
  // the moment it actually ran, in this gate and in the real preview iframe
  // alike (both load the same built public/preview/runtime.js). Fixed by
  // adding `define: { global: "globalThis" }` to the esbuild options.
  it("passes a screen that animates a value with Animated.timing", async () => {
    const code = `import { useEffect, useRef } from "react"
import { Animated, Text, View } from "react-native"
export default function Home() {
  const v = useRef(new Animated.Value(0)).current
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 100, useNativeDriver: false }).start()
  }, [v])
  return (
    <View>
      <Text>Progress</Text>
      <Animated.View style={{ opacity: v, width: 10, height: 10, backgroundColor: "#000" }} />
    </View>
  )
}
`
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(true)
  }, 15000)

  // A looping animation rewrites inline styles every frame; settling on the markup made every mount of such a
  // screen wait out the whole mount timeout (20 s for a habit tracker's progress ring).
  it("settles a screen whose animation never stops", async () => {
    const code = `import { useEffect, useState } from "react"
import { Text, View } from "react-native"
export default function Home() {
  const [n, setN] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setN((x) => x + 1), 10)
    return () => clearInterval(t)
  }, [])
  return (
    <View>
      <Text>Pulse</Text>
      <View style={{ width: 10, height: 10, opacity: (n % 7) / 7, transform: [{ translateX: (n % 13) / 3 }] }} />
    </View>
  )
}
`
    await renderGate(baseWorkspace(code), ["app/home.tsx"])
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(true)
    expect(r.ms).toBeLessThan(1000)
  }, 15000)

  it("rejects a screen that throws on mount", async () => {
    const code = `export default function Home() {
  throw new Error("boom on mount")
}
`
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "render_error" && d.message.includes("boom on mount"))).toBe(true)
  }, 15000)

  it("rejects a screen that throws when the record is missing", async () => {
    const code = `import { Text } from "react-native"
import { useLocalSearchParams } from "expo-router"
import { useRecord } from "@/lib/backend"

export default function Home() {
  const { id } = useLocalSearchParams<{ id?: string }>()
  const { data } = useRecord("items", id)
  return <Text>{data.title}</Text>
}
`
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "render_error")).toBe(true)
  }, 15000)

  it("opens a detail screen with a record of its own collection, not just the first one", async () => {
    // trips comes first, so the entry screen used to get a trip id, show "not found" and never reach the crash.
    const twoCollections = normalizeDataModel(
      {
        collections: [
          { name: "trips", label: "Trips", fields: [{ name: "name", type: "string" }], seed: [{ id: "t1", name: "Lisbon", createdAt: "2026-01-01" }] },
          { name: "entries", label: "Entries", fields: [{ name: "notes", type: "string" }], seed: [{ id: "e1", notes: "Tram 28", createdAt: "2026-01-02" }] },
        ],
        settings: {},
        user: { name: "Alex", email: "alex@example.com" },
      },
      "test-hash"
    )
    const code = `import { Text } from "react-native"
import { useLocalSearchParams } from "expo-router"
import { useRecord } from "@/lib/backend"

export default function EntryDetail() {
  const { id } = useLocalSearchParams<{ id?: string }>()
  const { data } = useRecord("entries", id)
  if (!data) return <Text>Entry not found</Text>
  const theme = {} as { shadow: { sm: string } }
  return <Text>{data.notes} {theme.shadow.sm}</Text>
}
`
    const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, twoCollections)
    const r = await renderGate({ files: { ...files, "app/home.tsx": code } }, ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "render_error" && d.message.includes('{"id":"e1"}'))).toBe(true)
  }, 15000)

  it("passes when the missing-record case is handled", async () => {
    const code = `import { Text } from "react-native"
import { useLocalSearchParams } from "expo-router"
import { useRecord } from "@/lib/backend"

export default function Home() {
  const { id } = useLocalSearchParams<{ id?: string }>()
  const { data } = useRecord("items", id)
  if (!data) return <Text>Not found</Text>
  return <Text>{data.title}</Text>
}
`
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(true)
  }, 15000)

  // The replacement for the @/lib/backend tests above: a real Zustand store
  // (no platform file -- the AI writes this itself), persisted through
  // @react-native-async-storage/async-storage, which the preview bundle
  // backs with the real zustand package, not a stand-in.
  it("mounts a screen reading from an AI-written Zustand store", async () => {
    const store = `import { create } from "zustand"
type Item = { id: string; title: string }
type Store = { items: Item[] }
export const useItemsStore = create<Store>(() => ({ items: [{ id: "i1", title: "First" }] }))
`
    const code = `import { Text, View } from "react-native"
import { useItemsStore } from "@/stores/useItemsStore"
export default function Home() {
  const items = useItemsStore((s) => s.items)
  return (
    <View>
      {items.map((i) => <Text key={i.id}>{i.title}</Text>)}
    </View>
  )
}
`
    const ws = baseWorkspace(code)
    const r = await renderGate({ files: { ...ws.files, "stores/useItemsStore.ts": store } }, ["app/home.tsx"])
    expect(r.ok).toBe(true)
  }, 15000)

  it("mounts a screen reading from @/lib/api with React Query, and survives pressing its insert button", async () => {
    const code = `import { Text, View, Pressable } from "react-native"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
export default function Home() {
  const qc = useQueryClient()
  const { data: items = [] } = useQuery({ queryKey: ["items"], queryFn: () => api.get("/collections/items").then((r) => r.data) })
  const insert = useMutation({
    mutationFn: (title: string) => api.post("/collections/items", { title }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["items"] }),
  })
  return (
    <View>
      {items.map((i: { id: string; title: string }) => <Text key={i.id}>{i.title}</Text>)}
      <Pressable onPress={() => insert.mutate("New item")}><Text>Add</Text></Pressable>
    </View>
  )
}
`
    // useQuery/useMutation read their QueryClient from context (no client passed explicitly,
    // same as the real backend-conversion prompt writes), so this needs the real compiled
    // root layout: only compileManifest's connected:true output wraps the app in
    // QueryClientProvider (shared/manifest/compile.ts rootLayoutFile).
    const manifest: AppManifest = {
      schemaVersion: 1,
      app: { name: plan.appName, slug: "render-test-app" },
      screens: { home: { title: "Home", presentation: "tab", icon: "home-outline" } },
      navigation: { tabs: ["home"], initial: "home" },
      collections: { items: { label: "Items", fields: { title: { type: "string" } }, seed: data.collections[0].seed } },
      allowedPackages: [],
    }
    const ws = baseWorkspace(code)
    const r = await renderGate({ files: { ...ws.files, ...compileManifest(manifest, { queryClientModule: "@/lib/api" }) } }, ["app/home.tsx"])
    expect(r.ok).toBe(true)
  }, 15000)

  it("rejects a Zustand-backed lookup-by-id accessed without checking it's found", async () => {
    const store = `import { create } from "zustand"
type Item = { id: string; title: string }
type Store = { items: Item[] }
export const useItemsStore = create<Store>(() => ({ items: [] }))
export const useItem = (id: string) => useItemsStore((s) => s.items.find((i) => i.id === id))
`
    const code = `import { Text } from "react-native"
import { useLocalSearchParams } from "expo-router"
import { useItem } from "@/stores/useItemsStore"
export default function Home() {
  const { id } = useLocalSearchParams<{ id?: string }>()
  const item = useItem(id ?? "")
  return <Text>{item.title}</Text>
}
`
    const ws = baseWorkspace(code)
    const r = await renderGate({ files: { ...ws.files, "stores/useItemsStore.ts": store } }, ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "render_error")).toBe(true)
  }, 15000)

  it("rejects a render loop (setState called unconditionally during render)", async () => {
    const code = `import { useState } from "react"
import { Text } from "react-native"
export default function Home() {
  const [n, setN] = useState(0)
  setN(n + 1)
  return <Text>{n}</Text>
}
`
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.severity === "error")).toBe(true)
  }, 15000)

  it("rejects a screen that renders nothing", async () => {
    const code = `export default function Home() {
  return null
}
`
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "blank_screen")).toBe(true)
  }, 15000)

  it("rejects a screen that crashes on a button press", async () => {
    const code = `import { Pressable, Text } from "react-native"
export default function Home() {
  return (
    <Pressable role="button" aria-label="Boom" onPress={() => { throw new Error("press boom") }}>
      <Text>Boom</Text>
    </Pressable>
  )
}
`
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "press_error" && d.message.includes("press boom"))).toBe(true)
  }, 15000)

  it("presses one of many identical rows, and still reaches a distinct button after them that shares their component", async () => {
    // 15 rows from one list run the same handler; pressing each (as before) would use up the 12-press cap before
    // reaching Delete, which is drawn by the same Row component but given its own handler.
    const code = `import { useState } from "react"
import { Pressable, Text, View } from "react-native"
function Row({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable role="button" aria-label={label} onPress={onPress}>
      <Text>{label}</Text>
    </Pressable>
  )
}
export default function Home() {
  const [picked, setPicked] = useState(0)
  return (
    <View>
      <Text>Picked {picked}</Text>
      {Array.from({ length: 15 }, (_, i) => <Row key={i} label={"Item " + i} onPress={() => setPicked(i)} />)}
      <Row label="Delete" onPress={() => { throw new Error("delete boom") }} />
    </View>
  )
}
`
    const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics.some((d) => d.code === "press_error" && d.message.includes("delete boom"))).toBe(true)
  }, 15000)

  it("ignores a screen this change didn't touch", async () => {
    const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, data)
    const ws: Workspace = {
      files: {
        ...files,
        "app/broken.tsx": `export default function Broken() { throw new Error("pre-existing") }`,
        "app/home.tsx": `import { Text } from "react-native"\nexport default function Home() { return <Text>Fine</Text> }`,
      },
    }
    const r = await renderGate(ws, ["app/home.tsx"])
    expect(r.ok).toBe(true)
  }, 15000)

  it("VERIFY_DEBUG_INJECT=crash blocks an otherwise-valid screen, outside production", async () => {
    const code = `import { Text } from "react-native"
export default function Home() {
  return <Text>Fine</Text>
}
`
    const env = process.env as Record<string, string | undefined>
    const prevInject = env.VERIFY_DEBUG_INJECT
    const prevEnv = env.NODE_ENV
    env.VERIFY_DEBUG_INJECT = "crash"
    env.NODE_ENV = "test"
    try {
      const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
      expect(r.ok).toBe(false)
    } finally {
      env.VERIFY_DEBUG_INJECT = prevInject
      env.NODE_ENV = prevEnv
    }
  }, 15000)

  it("VERIFY_DEBUG_INJECT=crash is ignored in production", async () => {
    const code = `import { Text } from "react-native"
export default function Home() {
  return <Text>Fine</Text>
}
`
    const env = process.env as Record<string, string | undefined>
    const prevInject = env.VERIFY_DEBUG_INJECT
    const prevEnv = env.NODE_ENV
    env.VERIFY_DEBUG_INJECT = "crash"
    env.NODE_ENV = "production"
    try {
      const r = await renderGate(baseWorkspace(code), ["app/home.tsx"])
      expect(r.ok).toBe(true)
    } finally {
      env.VERIFY_DEBUG_INJECT = prevInject
      env.NODE_ENV = prevEnv
    }
  }, 15000)
})

describe("renderGate with relations, counts and queries", () => {
  const social = normalizeDataModel(
    {
      collections: [
        { name: "profiles", label: "Profiles", fields: [{ name: "handle", type: "string" }], seed: [{ id: "p1", handle: "ann" }] },
        {
          name: "posts",
          label: "Posts",
          fields: [{ name: "author", type: "relation", to: "profiles" }, { name: "text", type: "text" }],
          derived: { likeCount: { count: "likes.post" } },
          seed: [{ id: "s1", author: "p1", text: "hello" }],
        },
        { name: "likes", label: "Likes", fields: [{ name: "post", type: "relation", to: "posts" }], unique: [["post", "ownerId"]], seed: [{ id: "l1", post: "s1" }] },
      ],
      settings: {},
      user: { name: "Alex", email: "alex@example.com" },
    },
    "social-hash"
  )
  const connectedFiles = (screen: string): Workspace => {
    const manifest: AppManifest = {
      schemaVersion: 1,
      app: { name: plan.appName, slug: "render-test-app" },
      screens: { home: { title: "Home", presentation: "tab", icon: "home-outline" } },
      navigation: { tabs: ["home"], initial: "home" },
      collections: {},
      allowedPackages: [],
    }
    const files = platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, social)
    return { files: { ...files, ...compileManifest(manifest, { queryClientModule: "@/lib/api" }), "app/home.tsx": screen } }
  }
  // Throws while rendering when the data isn't what the real server would answer, so a wrong fake fails the gate.
  const screen = (check: string) => `import { Text, View } from "react-native"
import { useQuery } from "@tanstack/react-query"
import { api } from "@/lib/api"
export default function Home() {
  const { data } = useQuery({
    queryKey: ["posts"],
    queryFn: () => api.post("/collections/posts/query", { where: { author: "p1" }, expand: ["author"], limit: 5 }).then((r) => r.data),
  })
  const first = data?.items?.[0]
  ${check}
  return (
    <View>
      <Text>{first ? first.text : "loading"}</Text>
    </View>
  )
}
`

  it("answers a query with the filtered page, the expanded parent and the derived count", async () => {
    const check = `if (first && (first.author_?.handle !== "ann" || first.likeCount !== 1 || data.items.length !== 1)) throw new Error("the fake answered " + JSON.stringify(first))`
    const r = await renderGate(connectedFiles(screen(check)), ["app/home.tsx"])
    expect(r.diagnostics.map((d) => d.message)).toEqual([])
    expect(r.ok).toBe(true)
  }, 15000)

  // The generated data layer (app-project/data-layer.ts) run for real, in both modes, under a screen that uses only the hooks.
  const withHooks = (mode: "local" | "connected", screenCode: string): Workspace => {
    const ws = mode === "connected" ? connectedFiles(screenCode) : baseWorkspace(screenCode)
    const base = mode === "connected" ? ws.files : { ...platformFiles(plan, { themes: fallbackThemes(plan), activeId: "original", hash: "t" }, social), "app/home.tsx": screenCode }
    return { files: { ...base, ...platformKitUpdates(base), ...dataLayerFiles(social, mode === "local" ? "local" : restClient, "p1") } }
  }
  // Reports what it ends up showing by throwing, so the gate's diagnostic carries the final state: "final:<likeCount>" once the like was toggled.
  const hookScreen = `import { useEffect, useState } from "react"
import { Text, View } from "react-native"
import { useLikes } from "@/hooks/useLikes"
import { usePosts } from "@/hooks/usePosts"
export default function Home() {
  const { items } = usePosts()
  const { toggle } = useLikes()
  const [toggled, setToggled] = useState(false)
  const post = items[0]
  useEffect(() => {
    if (post && !toggled) {
      toggle("s1")
      setToggled(true)
    }
  }, [post, toggled, toggle])
  if (post && post.author_?.handle !== "ann") throw new Error("wrong parent " + JSON.stringify(post))
  if (post && toggled && post.likeCount !== 1) throw new Error("final:" + post.likeCount)
  return (
    <View>
      <Text>{post?.text ?? "loading"}</Text>
    </View>
  )
}
`
  // The seed has one like on the post, someone else's. In both modes the current user has no like yet, so the toggle adds one.
  for (const [mode, final] of [["local", "final:2"], ["connected", "final:2"]] as const) {
    it(`${mode}: the generated hooks join the parent, count likes and toggle a like (${final})`, async () => {
      const r = await renderGate(withHooks(mode, hookScreen), ["app/home.tsx"])
      const said = r.diagnostics.map((d) => d.message).join(" | ")
      expect(said).toContain(final)
      expect(said).not.toContain("wrong parent")
    }, 20000)
  }

  // Expo gives app code process.env; the preview must too, or a client's config file fails as it loads.
  it("app code can read process.env, as it can on a phone", async () => {
    const code = `import { Text } from "react-native"
const url = process.env.EXPO_PUBLIC_URL || "fallback"
export default function Home() {
  return <Text>{url}</Text>
}
`
    const r = await renderGate(connectedFiles(code), ["app/home.tsx"])
    expect(r.diagnostics.map((d) => d.message)).toEqual([])
  }, 60000)

  // The layout loads before any screen is mounted, so its crash shows only as the error card.
  it("fails a screen when the root layout itself can't load", async () => {
    const { files } = connectedFiles(`import { Text } from "react-native"
export default function Home() {
  return <Text>hi</Text>
}
`)
    const layout = `throw new Error("layout broke")
export default function Layout() {
  return null
}
`
    const r = await renderGate({ files: { ...files, "app/_layout.tsx": layout } }, ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics[0].message).toContain("layout broke")
  }, 60000)

  it.each([
    ["signed out", "user: null,", "reached sign-in"],
    ["signed in", `user: { id: "u1", name: "Alex", email: "alex@example.com" },`, "reached home"],
  ])("app launch with no backend: %s", async (_, user, reached) => {
    const open = normalizeDataModel({ collections: [{ name: "items", label: "Items", fields: [{ name: "title", type: "string" }], seed: [] }] }, "h")
    const hooks = dataLayerFiles({ ...open, collections: open.collections.map((c) => ({ ...c, access: "shared" as const })) }, "local", "p1")
    const screen = (name: string) => `export default function Screen(): null {
  throw new Error("reached ${name}")
}
`
    const manifest: AppManifest = {
      schemaVersion: 1,
      app: { name: "Render Test App", slug: "render-test" },
      screens: { home: { title: "Home", presentation: "stack" }, "sign-in": { title: "Sign in", presentation: "stack" } },
      navigation: { tabs: [], initial: "home" },
      collections: {},
      allowedPackages: ["react", "react-native"],
    }
    const files: Record<string, string> = { ...baseWorkspace(screen("home")).files, "app/sign-in.tsx": screen("sign-in"), ...hooks }
    files["stores/useAuthStore.ts"] = files["stores/useAuthStore.ts"].replace("user: null,", user)
    Object.assign(files, compileManifest(manifest, { files }))
    // The gate checks screens, not app/index.tsx: a screen that goes to "/" gets there the way a launch does.
    files["app/launch.tsx"] = `import { Redirect } from "expo-router"
export default function Launch() {
  return <Redirect href="/" />
}
`
    const r = await renderGate({ files }, ["app/launch.tsx"])
    expect(r.diagnostics.map((d) => d.message).join("\n")).toContain(reached)
  }, 60000)

  // The gate has no network: what matters is that the real client loads in the sandbox and the screen renders.
  it("supabase: the client and the generated hooks load, and a screen renders while they wait", async () => {
    const client = supabaseClient("")
    const config = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" }
    const withAccounts = { ...social, collections: social.collections.map((c) => ({ ...c, access: "shared" as const })) }
    const { files } = connectedFiles(`import { Text } from "react-native"
import { useAuth } from "@/hooks/useAuth"
import { usePosts } from "@/hooks/usePosts"
export default function Home() {
  const { items, isLoading } = usePosts()
  const auth = useAuth()
  if (!isLoading && !items.length) throw new Error("not loading")
  return <Text>{auth.user?.name ?? "loading"}</Text>
}
`)
    const layout = files["app/_layout.tsx"].replace('"@/lib/api"', JSON.stringify(client.queryClientModule))
    const r = await renderGate({ files: { ...files, "app/_layout.tsx": layout, ...client.files({ appSlug: "p1", config }), ...platformKitUpdates(files), ...dataLayerFiles(withAccounts, client, "p1") } }, ["app/home.tsx"])
    expect(r.diagnostics.map((d) => d.message)).toEqual([])
    expect(r.ok).toBe(true)
  }, 60000)

  it("supabase: a live app renders without connecting to its owner's backend", async () => {
    const client = supabaseClient("")
    const { files } = connectedFiles(`import { Text } from "react-native"
import { useLiveData } from "@/lib/live"
export default function Home() {
  useLiveData(null)
  return <Text>Chat</Text>
}
`)
    const data = { ...social, collections: social.collections.map((c) => (c.name === "posts" ? { ...c, live: true as const } : c)) }
    const live = liveSource(data, { queryClientModule: client.queryClientModule, features: { ...NO_BACKEND_FEATURES, live: true }, files })!
    const layout = files["app/_layout.tsx"].replace('"@/lib/api"', JSON.stringify(client.queryClientModule))
    const r = await renderGate({ files: { ...files, "app/_layout.tsx": layout, [LIVE_PATH]: live.file, ...client.files({ appSlug: "p1", config: client.nowhere }), ...platformKitUpdates(files), ...dataLayerFiles(data, client, "p1") } }, ["app/home.tsx"])
    expect(r.diagnostics.map((d) => d.message)).toEqual([])
    expect(r.ok).toBe(true)
  }, 60000)

  it("still catches a screen that reads an expanded parent it never asked for", async () => {
    const code = screen(`if (first) console.log(first.author_.handle)`).replace(`expand: ["author"], `, "")
    const r = await renderGate(connectedFiles(code), ["app/home.tsx"])
    expect(r.ok).toBe(false)
    expect(r.diagnostics[0]).toMatchObject({ code: "render_error" })
  }, 15000)
})

// The gate runs generated code inside the backend process, so nothing handed to that code may be an
// object or function from the backend's own realm: its `.constructor` is the backend's Function, which
// reaches `process` and the server's secrets. Each probe reports `typeof process` as seen through one
// handle the gate gives the page; "undefined" means the handle belongs to the page's own realm.
//
// This closes only what the gate itself injects. jsdom's own built-ins (console, timers, document, window,
// location, ...) are still backend-realm objects, so a jsdom window remains no isolation boundary: running the gate
// in a separate process with an empty environment and no file access is the real fix.
describe("renderGate isolation from the backend realm", () => {
  // `fn` is how the probe reaches a Function constructor from the handle under test.
  const probe = (fn: string) => `export default function Home() {
  const F = ${fn}
  throw new Error("probe:" + F("return typeof process")())
}
`
  // A bridge message is received by page code, so its payload is probed from inside a listener.
  const listenerProbe = `const w = window as any
w.__probe = "no message seen"
w.addEventListener("message", (e: any) => {
  w.__probe = e.data.constructor.constructor("return typeof process")()
})
export default function Home() {
  throw new Error("probe:" + w.__probe)
}
`
  const g = "(globalThis as any)"
  const handles: [string, string][] = [
    ["fetch", `${g}.fetch.constructor`],
    ["matchMedia", `${g}.matchMedia.constructor`],
    ["ResizeObserver", `${g}.ResizeObserver.constructor`],
    ["reportError", `${g}.reportError.constructor`],
    ["preview config object", `${g}.__PREVIEW_CFG__.constructor.constructor`],
  ]

  it.each(handles)("gives generated code no backend-realm %s", async (_name, handle) => {
    const r = await renderGate(baseWorkspace(probe(handle)), ["app/home.tsx"])
    const message = r.diagnostics.map((d) => d.message).join("\n")
    expect(message).toContain("probe:undefined")
  }, 15000)

  it("gives generated code no backend-realm objects in bridge messages", async () => {
    const r = await renderGate(baseWorkspace(listenerProbe), ["app/home.tsx"])
    const message = r.diagnostics.map((d) => d.message).join("\n")
    expect(message).toContain("probe:undefined")
  }, 15000)
})

// The window runs in a child process: everything above can still be escaped through jsdom's own built-ins, so what
// matters is what the process they escape into can reach. Each probe runs code in the page that reaches the worker's
// real Function constructor, the way hostile generated code would.
const probeScreen = (body: string) => `export default function Home() {
  let out = ""
  try {
    out = String(console.log.constructor(${JSON.stringify(body)})())
  } catch (e) {
    out = "ERR:" + (e as { code?: string }).code
  }
  throw new Error("probe:" + out)
}
`
const probeMessage = (r: GateResult) => r.diagnostics.map((d) => d.message).join("\n")

describe("renderGate runs in a separate, secret-free process", () => {
  it("is not the API process and does not see the API's environment", async () => {
    process.env.RENDER_CANARY = "api-secret"
    try {
      const pid = await renderGate(baseWorkspace(probeScreen("return String(process.pid)")), ["app/home.tsx"])
      expect(probeMessage(pid)).toContain("probe:")
      expect(probeMessage(pid)).not.toContain("probe:" + process.pid)

      const env = await renderGate(baseWorkspace(probeScreen("return String(process.env.RENDER_CANARY)")), ["app/home.tsx"])
      expect(probeMessage(env)).toContain("probe:undefined")
    } finally {
      delete process.env.RENDER_CANARY
    }
  }, 20000)

  it("fails a check whose worker dies, and the next check gets a fresh worker", async () => {
    const crashed = await renderGate(baseWorkspace(probeScreen("process.exit(1)")), ["app/home.tsx"])
    expect(crashed.ok).toBe(false)
    expect(probeMessage(crashed)).toContain("stopped unexpectedly")

    const code = `import { Text } from "react-native"
export default function Home() {
  return <Text>Fine</Text>
}
`
    expect((await renderGate(baseWorkspace(code), ["app/home.tsx"])).ok).toBe(true)
  }, 30000)
})

// The production bundle, started the way the server starts it: Node's permission model limits the worker to its own
// files, node_modules and the preview bundle, and forbids starting processes.
describe.skipIf(!["--permission", "--experimental-permission"].some((f) => process.allowedNodeEnvironmentFlags.has(f)))(
  "the built render worker under Node's permission model",
  () => {
    let outdir = ""
    let secret = ""
    let child: ChildProcess

    beforeAll(() => {
      outdir = mkdtempSync(path.join(BACKEND_ROOT, ".tmp-render-worker-"))
      secret = path.join(BACKEND_ROOT, `.tmp-secret-${process.pid}.env`)
      writeFileSync(secret, "TOP_SECRET")
      execFileSync(process.execPath, ["scripts/build.mjs"], { cwd: BACKEND_ROOT, env: { ...process.env, BUILD_OUTDIR: path.basename(outdir) } })
      child = spawnRenderWorker(path.join(outdir, "render-worker.js"))
    }, 60000)

    afterAll(() => {
      child?.kill()
      rmSync(outdir, { recursive: true, force: true })
      rmSync(secret, { force: true })
    })

    const check = (code: string) =>
      new Promise<GateResult>((resolve) => {
        child.once("message", (reply: RenderReply) => resolve(reply.result))
        child.send({ id: 1, ws: baseWorkspace(code), changed: ["app/home.tsx"], crashFirstScreen: false })
      })

    it("still renders screens", async () => {
      const code = `import { Text } from "react-native"
export default function Home() {
  return <Text>Fine</Text>
}
`
      expect((await check(code)).ok).toBe(true)
    }, 30000)

    it("cannot read a file outside what it was given", async () => {
      const r = await check(probeScreen("return process.getBuiltinModule('node:fs').readFileSync(" + JSON.stringify(secret) + ", 'utf8')"))
      expect(probeMessage(r)).toContain("probe:ERR:ERR_ACCESS_DENIED")
    }, 30000)

    it("cannot start a process", async () => {
      const r = await check(probeScreen("return process.getBuiltinModule('node:child_process').execSync('echo hi')"))
      expect(probeMessage(r)).toContain("probe:ERR:ERR_ACCESS_DENIED")
    }, 30000)
  }
)

describe("warmRenderGate", () => {
  it("loads the worker's window ahead of time and never throws", async () => {
    await expect(warmRenderGate()).resolves.toBeUndefined()
    const code = `import { Text } from "react-native"\nexport default function Home() {\n  return <Text>Fine</Text>\n}\n`
    const t0 = performance.now()
    expect((await renderGate(baseWorkspace(code), ["app/home.tsx"])).ok).toBe(true)
    expect(performance.now() - t0).toBeLessThan(1500)
  }, 30000)
})
