import { afterEach, describe, expect, it, vi } from "vitest"
import { createProject, SupabaseRevokedError } from "../management"

afterEach(() => vi.unstubAllGlobals())

describe("supabase management", () => {
  it("creates a project with region_selection only (Supabase refuses `region` alongside it)", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ref: "abc", name: "App", status: "COMING_UP" }), { status: 201 }))
    vi.stubGlobal("fetch", fetchMock)
    await createProject("tok", { name: "App", organization_slug: "org", db_pass: "pw", region: "apac" })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://api.supabase.com/v1/projects")
    expect(init.headers.authorization).toBe("Bearer tok")
    const body = JSON.parse(init.body)
    expect(body.region_selection).toEqual({ type: "smartGroup", code: "apac" })
    expect(body).not.toHaveProperty("region")
  })

  it("maps a 401 to a revoked-link error and a 429 to a retry message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("{}", { status: 401 })).mockResolvedValueOnce(new Response("{}", { status: 429 })))
    await expect(createProject("t", { name: "a", organization_slug: "o", db_pass: "p", region: "apac" })).rejects.toBeInstanceOf(SupabaseRevokedError)
    await expect(createProject("t", { name: "a", organization_slug: "o", db_pass: "p", region: "apac" })).rejects.toMatchObject({ status: 429 })
  })
})
