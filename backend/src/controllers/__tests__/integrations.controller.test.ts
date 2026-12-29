import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const m = vi.hoisted(() => ({ getCurrentUser: vi.fn(), forgetGithub: vi.fn(), forgetExpo: vi.fn(), forgetSupabase: vi.fn() }))

vi.mock("../../services/current-user", async (orig) => ({ ...(await orig<typeof import("../../services/current-user")>()), getCurrentUser: m.getCurrentUser }))
vi.mock("../../services/github/connect", async (orig) => ({ ...(await orig<typeof import("../../services/github/connect")>()), forgetConnection: m.forgetGithub }))
vi.mock("../../services/publish/publish.service", async (orig) => ({ ...(await orig<typeof import("../../services/publish/publish.service")>()), forgetExpoUserConnection: m.forgetExpo }))
// No OAuth credentials, so a connect stops at once and redirects straight back: where to is what these tests check.
vi.mock("../../services/github/config", async (orig) => ({ ...(await orig<typeof import("../../services/github/config")>()), isConnectConfigured: () => false }))
vi.mock("../../services/app-backend/supabase/config", async (orig) => ({ ...(await orig<typeof import("../../services/app-backend/supabase/config")>()), isConnectConfigured: () => false }))
vi.mock("@/db/projects", async (orig) => ({ ...(await orig<typeof import("@/db/projects")>()), getProjectStatusForUser: async () => null }))
vi.mock("../../services/app-backend/connections", async (orig) => ({ ...(await orig<typeof import("../../services/app-backend/connections")>()), forgetConnection: m.forgetSupabase }))

const { app } = await import("../../index")

const auth = { Authorization: "Bearer token" }

beforeEach(() => {
  vi.clearAllMocks()
  m.getCurrentUser.mockResolvedValue({ id: "u1" })
})

describe("DELETE /api/integrations/:id", () => {
  it("forgets only the named account link", async () => {
    expect((await request(app).delete("/api/integrations/github").set(auth)).status).toBe(200)
    expect(m.forgetGithub).toHaveBeenCalledWith("u1")
    expect((await request(app).delete("/api/integrations/supabase").set(auth)).status).toBe(200)
    expect(m.forgetSupabase).toHaveBeenCalledWith("u1", "supabase")
    expect(m.forgetExpo).not.toHaveBeenCalled()
  })

  it("404s for an integration that isn't live, and needs a signed-in user", async () => {
    expect((await request(app).delete("/api/integrations/stripe").set(auth)).status).toBe(404)
    m.getCurrentUser.mockResolvedValue(null)
    expect((await request(app).delete("/api/integrations/github")).status).toBe(401)
  })
})

describe("connecting from Integrations", () => {
  it("starts without a project and comes back to the Integrations page", async () => {
    for (const path of ["/api/github/connect?from=integrations", "/api/backend-providers/supabase/connect?from=integrations"]) {
      const res = await request(app).get(path).set(auth)
      expect(res.status).toBe(303)
      expect(new URL(res.headers.location).pathname).toBe("/integrations")
    }
    // Importing from home still goes home.
    expect(new URL((await request(app).get("/api/github/connect").set(auth)).headers.location).pathname).toBe("/")
  })

  it("still checks the project when one is named", async () => {
    const res = await request(app).get("/api/github/connect?projectId=not-mine").set(auth)
    expect(res.status).toBe(404)
  })
})
