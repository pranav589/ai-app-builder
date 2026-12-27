import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  loadProject: vi.fn(),
  getBackend: vi.fn(),
  ensureAppKey: vi.fn(),
  builderUrl: vi.fn(),
  runChange: vi.fn(),
  commitSnapshot: vi.fn(),
}))

vi.mock("../history", () => ({ loadProject: m.loadProject }))
vi.mock("../../app-backend/app-backend", () => ({ getBackend: m.getBackend, ensureAppKey: m.ensureAppKey, readEnv: () => ({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_PUBLISHABLE_KEY: "pk" }) }))
vi.mock("../../app-project/with-backend", () => ({ builderUrl: m.builderUrl }))
vi.mock("../../verify/run", () => ({ runChange: m.runChange }))
vi.mock("../../versions/store", () => ({ commitSnapshot: m.commitSnapshot }))

import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { dataLayerFiles } from "../../app-project/data-layer"
import { restClient } from "../../app-project/rest-client"
import { supabaseClient } from "../../app-backend/supabase/client"

const { convertBackend, pickTargets } = await import("../backend-conversion")

const LOCAL = { provider: "local" as const }
const PROXIED = { provider: "supabase" as const, projectRef: "ref1" }
const manifest = { schemaVersion: 1, app: { name: "App", slug: "app" }, screens: {}, navigation: { tabs: [], initial: "home" }, collections: {}, allowedPackages: [] }

beforeEach(() => {
  m.loadProject.mockReset().mockResolvedValue({ id: "p1", previewScreens: null })
  m.getBackend.mockReset().mockResolvedValue({ projectId: "p1", provider: "supabase", status: "ready", appKey: null })
  m.ensureAppKey.mockReset().mockResolvedValue("key-1")
  m.builderUrl.mockReset().mockResolvedValue("https://builder.example")
  m.runChange.mockReset()
  m.commitSnapshot.mockReset().mockImplementation(async (_id: string, doc: unknown) => ({ version: 2, doc }))
})

describe("pickTargets", () => {
  it("connect: picks every stores/** file, plus app files importing a store or the seed data", () => {
    const files = {
      "stores/useTasksStore.ts": "export const useTasksStore = () => {}",
      "app/home.tsx": `import { useTasksStore } from "@/stores/useTasksStore"\nexport default function Home() { return null }`,
      "app/seeded.tsx": `import seed from "@/data/seed.json"\nexport default function X() { return null }`,
      "app/unrelated.tsx": `export default function Y() { return null }`,
      "lib/api.ts": "export const api = {}",
    }
    expect(pickTargets(files, null).sort()).toEqual(["app/home.tsx", "app/seeded.tsx", "stores/useTasksStore.ts"])
  })

  it("disconnect: picks every app file importing @/lib/api, not stores", () => {
    const files = {
      "app/home.tsx": `import { api } from "@/lib/api"\nexport default function Home() { return null }`,
      "app/unrelated.tsx": `export default function Y() { return null }`,
    }
    expect(pickTargets(files, restClient)).toEqual(["app/home.tsx"])
  })

  it("disconnect: a store is not a target (disconnecting is what creates them); a hook that calls the api is", () => {
    const files = {
      "stores/useTasksStore.ts": "export const useTasksStore = () => {}",
      "hooks/useTasks.ts": `import { api } from "@/lib/api"
export const useTasks = () => api`,
    }
    expect(pickTargets(files, restClient)).toEqual(["hooks/useTasks.ts"])
  })

  it("ignores platform-owned files even if they happen to mention a store import", () => {
    const files = { "theme/index.tsx": `// @/stores/useTasksStore\nexport {}` }
    expect(pickTargets(files, null)).toEqual([])
  })
})

describe("repairing a backend the app already uses", () => {
  it("puts its client files back and asks the model for nothing", async () => {
    const direct = { ...PROXIED, direct: true as const }
    const data = normalizeDataModel({ collections: [{ name: "tasks", fields: [{ name: "title", type: "string" }], seed: [] }] }, "h")
    const hooks = dataLayerFiles(data, supabaseClient(""), "p1")
    m.getBackend.mockResolvedValue({ projectId: "p1", provider: "supabase", status: "ready" })
    m.loadProject.mockResolvedValue({ id: "p1", previewScreens: { v: 2, screens: [], data, files: { ...hooks, "lib/supabase.ts": "// old" }, manifest, backend: direct } })
    await convertBackend(null, "p1", direct)
    expect(m.runChange).not.toHaveBeenCalled()
    const files = m.commitSnapshot.mock.calls[0][1].files
    expect(files["lib/supabase.ts"]).toContain("createClient(")
    expect(files["hooks/useTasks.ts"]).toBe(hooks["hooks/useTasks.ts"])
  })
})

describe("convertBackend", () => {
  const baseDoc = {
    v: 2 as const,
    screens: [{ id: "home", name: "Home", state: "ready" as const, path: "app/home.tsx", code: `import { useTasksStore } from "@/stores/useTasksStore"\nexport default function Home() { return null }` }],
    files: { "stores/useTasksStore.ts": "export const useTasksStore = () => {}" },
    manifest: { ...manifest, screens: { home: { title: "Home" } } },
    backend: { provider: "supabase" as const, projectRef: "ref1" },
  }

  it("connect: adds lib/api.ts/.config.ts, runs the conversion, and commits one version", async () => {
    m.loadProject.mockResolvedValue({ id: "p1", previewScreens: baseDoc })
    // Mirrors what applyChangeSet actually returns: base.files plus the model's
    // edits, i.e. the lib/api.ts/.config.ts this function already injected
    // stay present (the model never touches them) and only the screen changed.
    m.runChange.mockImplementation(async (ws: { files: Record<string, string> }) => ({
      state: "committed",
      ws: { files: { ...ws.files, "app/home.tsx": "export default function Home() { return null }" } },
      changed: ["app/home.tsx"],
      intent: "x",
      attempts: [],
    }))

    const emit = vi.fn()
    const result = await convertBackend({ emit } as never, "p1", LOCAL)
    expect(result.converted).toBe(true)
    // The client builds its preview from the stream, so the converted code must be pushed to it.
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "screen_done", screen: expect.objectContaining({ id: "home", code: "export default function Home() { return null }" }) }))
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "files" }))
    // Files before screens: a screen that arrives before the files it imports crashes the preview.
    const types = emit.mock.calls.map(([e]) => (e as { type: string }).type)
    expect(types.indexOf("files")).toBeLessThan(types.indexOf("screen_done"))
    expect(m.ensureAppKey).toHaveBeenCalled()
    // The connected root layout must already be in place when runChange verifies the
    // conversion (a converted screen's useQuery/useMutation needs QueryClientProvider in
    // context during that very check), not added only afterward.
    const wsPassedToRunChange = m.runChange.mock.calls[0][0]
    expect(wsPassedToRunChange.files["app/_layout.tsx"]).toContain("QueryClientProvider")
    expect(m.commitSnapshot).toHaveBeenCalledTimes(1)
    const [projectId, committedDoc] = m.commitSnapshot.mock.calls[0]
    expect(projectId).toBe("p1")
    expect(committedDoc.files["lib/api.ts"]).toBeDefined()
    expect(committedDoc.files["lib/api-config.ts"]).toBeDefined()
    expect(committedDoc.files["app/_layout.tsx"]).toContain("QueryClientProvider")
  })

  it("connect: a verification failure still commits (lib/api.ts added, root layout wrapped) with a soft-failure message, not a throw", async () => {
    m.loadProject.mockResolvedValue({ id: "p1", previewScreens: baseDoc })
    m.runChange.mockResolvedValue({ state: "needs_user", reason: "exhausted", message: "still failing", attempts: [] })

    const result = await convertBackend(null, "p1", LOCAL)
    expect(result.converted).toBe(true)
    expect(result.message).toContain("still failing")
    expect(m.commitSnapshot).toHaveBeenCalledTimes(1)
  })

  it("disconnect: removes lib/api.ts/.config.ts and un-wraps the root layout", async () => {
    const connectedDoc = {
      ...baseDoc,
      backend: { provider: "local" as const },
      screens: [{ id: "home", name: "Home", state: "ready" as const, path: "app/home.tsx", code: `import { api } from "@/lib/api"\nexport default function Home() { return null }` }],
      files: { ...baseDoc.files, "lib/api.ts": "export const api = {}", "lib/api-config.ts": "export const API_URL = \"\"" },
    }
    m.loadProject.mockResolvedValue({ id: "p1", previewScreens: connectedDoc })
    m.runChange.mockImplementation(async (ws: { files: Record<string, string> }) => ({
      state: "committed",
      ws: { files: { ...ws.files, "app/home.tsx": "export default function Home() { return null }" } },
      changed: ["app/home.tsx"],
      intent: "x",
      attempts: [],
    }))

    const result = await convertBackend(null, "p1", PROXIED)
    expect(result.converted).toBe(true)
    const committedDoc = m.commitSnapshot.mock.calls[0][1]
    expect(committedDoc.files["lib/api.ts"]).toBeUndefined()
    expect(committedDoc.files["lib/api-config.ts"]).toBeUndefined()
    expect(committedDoc.files["app/_layout.tsx"]).not.toContain("QueryClientProvider")
  })

  it("does nothing but still return gracefully when there's no manifest yet", async () => {
    m.loadProject.mockResolvedValue({ id: "p1", previewScreens: { v: 2, screens: [], backend: { provider: "local" } } })
    const result = await convertBackend(null, "p1", LOCAL)
    expect(result.converted).toBe(false)
    expect(m.commitSnapshot).not.toHaveBeenCalled()
  })
})

describe("convertBackend with a data-hook layer", () => {
  const data = normalizeDataModel(
    {
      collections: [
        { name: "profiles", label: "Profiles", fields: [{ name: "handle", type: "string" }], seed: [] },
        { name: "posts", label: "Posts", fields: [{ name: "author", type: "relation", to: "profiles" }, { name: "text", type: "text" }], seed: [] },
      ],
      settings: {},
      user: { name: "A", email: "a@b.c" },
    },
    "h"
  )
  const screen = `import { usePosts } from "@/hooks/usePosts"\nexport default function Home() { const { items } = usePosts(); return null }`
  const docWith = (mode: "local" | "connected", extra: Record<string, string> = {}) => ({
    v: 2 as const,
    screens: [{ id: "home", name: "Home", state: "ready" as const, path: "app/home.tsx", code: screen }],
    files: { ...dataLayerFiles(data, mode === "local" ? "local" : restClient, "p1"), ...(mode === "connected" ? { "lib/api.ts": "export const api = {}", "lib/api-config.ts": "" } : {}), ...extra },
    data,
    manifest: { ...manifest, screens: { home: { title: "Home" } } },
    backend: { provider: mode === "local" ? ("local" as const) : ("supabase" as const), projectRef: "ref1" },
  })

  it("connect: swaps untouched hooks for their connected versions and deletes their stores, with no model call", async () => {
    m.loadProject.mockResolvedValue({ id: "p1", previewScreens: { ...docWith("local"), backend: PROXIED } })
    const result = await convertBackend(null, "p1", LOCAL)
    expect(result.converted).toBe(true)
    expect(m.runChange).not.toHaveBeenCalled()
    const files = m.commitSnapshot.mock.calls[0][1].files
    expect(files["hooks/usePosts.ts"]).toContain("useInfiniteQuery")
    expect(files["stores/usePostsStore.ts"]).toBeUndefined()
    expect(files["stores/useProfilesStore.ts"]).toBeUndefined()
    // The screen was never touched.
    expect(m.commitSnapshot.mock.calls[0][1].screens[0].code).toBe(screen)
  })

  it("disconnect: puts the local hooks and their stores back, with no model call", async () => {
    m.loadProject.mockResolvedValue({ id: "p1", previewScreens: { ...docWith("connected"), backend: LOCAL } })
    await convertBackend(null, "p1", PROXIED)
    expect(m.runChange).not.toHaveBeenCalled()
    const files = m.commitSnapshot.mock.calls[0][1].files
    expect(files["hooks/usePosts.ts"]).toContain("usePostsStore")
    expect(files["stores/usePostsStore.ts"]).toContain("persist")
    expect(files["lib/api.ts"]).toBeUndefined()
  })

  it("connect: an edited hook, and the store it still imports, go to the model; the screen does not", async () => {
    const edited = `${dataLayerFiles(data, "local", "p1")["hooks/usePosts.ts"]}\nexport const pinned = 1\n`
    m.loadProject.mockResolvedValue({ id: "p1", previewScreens: { ...docWith("local", { "hooks/usePosts.ts": edited }), backend: PROXIED } })
    m.runChange.mockResolvedValue({ state: "needs_user", reason: "exhausted", message: "still failing", attempts: [] })
    await convertBackend(null, "p1", LOCAL)
    const prompt = m.runChange.mock.calls[0][1] as string
    expect(prompt).toContain('<current path="hooks/usePosts.ts">')
    expect(prompt).toContain("mutateAsync")
    expect(prompt).not.toContain('<current path="app/home.tsx">')
    // The untouched profiles hook was swapped; its store is kept only because the edited hook still reads it.
    const files = m.commitSnapshot.mock.calls[0][1].files
    expect(files["hooks/useProfiles.ts"]).toContain("useInfiniteQuery")
    expect(files["stores/useProfilesStore.ts"]).toBeDefined()
  })
})
