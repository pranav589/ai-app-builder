import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ getBackend: vi.fn() }))
vi.mock("../app-backend", () => ({ getBackend: m.getBackend, ensureAppKey: vi.fn(), readEnv: () => ({ SUPABASE_URL: "https://new.supabase.co", SUPABASE_PUBLISHABLE_KEY: "pk" }) }))

import { backendClientFiles } from "../client-config"
import { supabaseClient } from "../supabase/client"

const doc = { v: 2 as const, screens: [], files: { "lib/supabase-config.ts": "// kept" }, backend: { provider: "supabase" as const, projectRef: "r", direct: true as const } }

beforeEach(() => m.getBackend.mockReset())

// A rebuild starts the platform's files over; without these every screen of a connected app fails to load.
describe("backendClientFiles", () => {
  it("writes a connected app's client for a rebuild", async () => {
    m.getBackend.mockResolvedValue({ projectId: "p1", provider: "supabase" })
    const files = await backendClientFiles("p1", doc, supabaseClient(""))
    expect(files["lib/supabase.ts"]).toContain("createClient(")
    expect(files["lib/supabase-config.ts"]).toContain("https://new.supabase.co")
  })

  it("keeps the files an app has when there is no backend to read from", async () => {
    m.getBackend.mockResolvedValue(null)
    expect(await backendClientFiles("p1", doc, supabaseClient(""))).toEqual({ "lib/supabase-config.ts": "// kept" })
  })
})
