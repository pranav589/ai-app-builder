import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { dataLayerFiles } from "@/lib/app-project/data-layer"
import { withoutBackend } from "../detach"
import { supabaseClient } from "../supabase/client"
import { restClient } from "../../app-project/rest-client"
import { schemaSql } from "../supabase/schema-sql"

const data = normalizeDataModel({ collections: [{ name: "notes", fields: [{ name: "title", type: "string" }], access: "private", seed: [] }] }, "h")
const config = { SUPABASE_URL: "https://owner.example", SUPABASE_PUBLISHABLE_KEY: "owner-key", API_URL: "https://owner.example", APP_KEY: "owner-key" }

const connected = (client: ReturnType<typeof supabaseClient>, direct: boolean) => {
  const files = { ...client.files({ appSlug: "p1", config }), ...dataLayerFiles(data, client, "p1") }
  // A hook the AI edited still calls the owner's client, so it must not survive either.
  files["hooks/useNotes.ts"] += "\n// pinned first\n"
  return { v: 2, screens: [], data, files, backend: { provider: "supabase", projectRef: "owner", ...(direct ? { direct: true } : {}) } }
}

describe("withoutBackend", () => {
  it.each([
    ["direct", connected(supabaseClient(""), true)],
    ["through this server", connected(restClient, false)],
  ])("leaves nothing of the owner's backend in a copy of an app connected %s", (_, doc) => {
    const copy = withoutBackend(doc, "p2") as { files: Record<string, string>; backend: unknown }
    expect(copy.backend).toEqual({ provider: "local" })
    expect(JSON.stringify(copy)).not.toMatch(/owner-key|owner\.example|"projectRef"|supabase|@\/lib\/api/)
    expect(copy.files["hooks/useNotes.ts"]).toBe(dataLayerFiles(data, "local", "p2")["hooks/useNotes.ts"])
    expect(copy.files["stores/useNotesStore.ts"]).toBeDefined()
  })

  it("keeps an older app's screens working, on a client that reaches nothing", () => {
    const doc = {
      v: 2,
      data,
      files: restClient.files({ appSlug: "p1", config }),
      screens: [{ id: "home", name: "Home", state: "ready", path: "app/home.tsx", code: 'import { api } from "@/lib/api"' }],
      manifest: { schemaVersion: 1, app: { name: "A", slug: "a" }, screens: { home: { title: "Home", presentation: "stack" } }, navigation: { tabs: [], initial: "home" }, collections: {}, allowedPackages: [] },
      backend: { provider: "supabase", projectRef: "owner" },
    }
    const copy = withoutBackend(doc, "p2") as { files: Record<string, string> }
    expect(JSON.stringify(copy)).not.toMatch(/owner-key|owner\.example/)
    expect(copy.files["lib/api.ts"]).toBeDefined()
    expect(copy.files["app/_layout.tsx"]).toContain("QueryClientProvider")
    expect(Object.keys(copy.files).some((p) => p.startsWith("stores/"))).toBe(false)
  })

  it("finds the owner's client in an app whose disconnect didn't convert", () => {
    const doc = { ...connected(supabaseClient(""), true), backend: { provider: "local" } }
    expect(JSON.stringify(withoutBackend(doc, "p2"))).not.toMatch(/owner-key|owner\.example/)
  })

  it("returns an app with nothing connected as it is", () => {
    const doc = { v: 2, screens: [], backend: { provider: "local" }, files: {} }
    expect(withoutBackend(doc, "p2")).toBe(doc)
  })
})

describe("schemaSql", () => {
  it("drops a computed field whose name isn't a plain identifier", () => {
    const hostile = normalizeDataModel({ collections: [{ name: "posts", fields: [], seed: [] }, { name: "likes", fields: [{ name: "post", type: "relation", to: "posts" }], seed: [] }] }, "h")
    hostile.collections[0].derived = { 'x"(); drop table posts; --': { count: "likes.post" } }
    expect(schemaSql(hostile)).not.toContain("drop table")
  })
})
