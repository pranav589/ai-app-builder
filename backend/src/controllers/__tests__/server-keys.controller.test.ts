import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const m = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  doc: {} as unknown,
  backend: null as unknown,
  token: "tok" as string | null,
  listSecretNames: vi.fn(),
  setSecrets: vi.fn(),
  deleteSecrets: vi.fn(),
}))

vi.mock("../../services/current-user", async (orig) => ({ ...(await orig<typeof import("../../services/current-user")>()), getCurrentUser: m.getCurrentUser }))
vi.mock("@/db/projects", async (orig) => ({ ...(await orig<typeof import("@/db/projects")>()), getProjectStatusForUser: async () => ({ id: "p1" }) }))
vi.mock("@/db", async (orig) => ({
  ...(await orig<typeof import("@/db")>()),
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [{ doc: m.doc }] }) }) }) },
}))
vi.mock("../../services/app-backend/app-backend", async (orig) => ({ ...(await orig<typeof import("../../services/app-backend/app-backend")>()), getBackend: async () => m.backend }))
vi.mock("../../services/app-backend/supabase/connect", async (orig) => ({
  ...(await orig<typeof import("../../services/app-backend/supabase/connect")>()),
  getAccessToken: async () => m.token,
  markRevoked: vi.fn(),
}))
vi.mock("../../services/app-backend/supabase/management", async (orig) => ({
  ...(await orig<typeof import("../../services/app-backend/supabase/management")>()),
  listSecretNames: m.listSecretNames,
  setSecrets: m.setSecrets,
  deleteSecrets: m.deleteSecrets,
}))

const { app } = await import("../../index")

const auth = { Authorization: "Bearer token" }
const withKeys = { v: 2, screens: [], backend: { provider: "supabase", direct: true }, manifest: { server: { secrets: { WEATHER_KEY: { label: "Weather key", url: "https://weather.example/keys" } } } } }
const ready = { provider: "supabase", status: "ready", externalProjectId: "ref1" }

beforeEach(() => {
  vi.clearAllMocks()
  m.getCurrentUser.mockResolvedValue({ id: "u1" })
  m.doc = withKeys
  m.backend = ready
  m.token = "tok"
  m.listSecretNames.mockResolvedValue(["WEATHER_KEY", "OTHER"])
  m.setSecrets.mockResolvedValue({})
  m.deleteSecrets.mockResolvedValue({})
})

describe("server keys", () => {
  it("lists the declared keys and which are set, never a value", async () => {
    const res = await request(app).get("/api/projects/p1/server-keys").set(auth)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ backend: "ready", provider: "Supabase", keys: [{ name: "WEATHER_KEY", label: "Weather key", help: null, url: "https://weather.example/keys", set: true }] })
    expect(m.listSecretNames).toHaveBeenCalledWith("tok", "ref1")
  })

  it("asks Supabase nothing while the app has no ready backend", async () => {
    m.backend = null
    const res = await request(app).get("/api/projects/p1/server-keys").set(auth)
    expect(res.body.backend).toBe("none")
    expect(res.body.provider).toBeNull()
    expect(res.body.keys[0].set).toBe(false)
    expect(m.listSecretNames).not.toHaveBeenCalled()
  })

  it("keeps no keys for an app whose calls still go through Tendril: it has no server side of its own", async () => {
    m.doc = { ...withKeys, backend: { provider: "supabase" } }
    expect((await request(app).get("/api/projects/p1/server-keys").set(auth)).body.backend).toBe("none")
    expect((await request(app).put("/api/projects/p1/server-keys/WEATHER_KEY").set(auth).send({ value: "x" })).status).toBe(409)
    expect(m.setSecrets).not.toHaveBeenCalled()
  })

  it("sets a declared key in the app's Supabase project, trimmed, and answers without the value", async () => {
    const res = await request(app).put("/api/projects/p1/server-keys/WEATHER_KEY").set(auth).send({ value: "  abc123 " })
    expect(res.status).toBe(200)
    expect(m.setSecrets).toHaveBeenCalledWith("tok", "ref1", [{ name: "WEATHER_KEY", value: "abc123" }])
    expect(JSON.stringify(res.body)).not.toContain("abc123")
  })

  it("refuses a key the app doesn't declare, an empty value, and an app without a backend", async () => {
    expect((await request(app).put("/api/projects/p1/server-keys/OTHER").set(auth).send({ value: "x" })).status).toBe(404)
    expect((await request(app).put("/api/projects/p1/server-keys/WEATHER_KEY").set(auth).send({ value: "  " })).status).toBe(400)
    m.backend = { ...ready, status: "provisioning" }
    expect((await request(app).put("/api/projects/p1/server-keys/WEATHER_KEY").set(auth).send({ value: "x" })).status).toBe(409)
    expect(m.setSecrets).not.toHaveBeenCalled()
  })

  it("asks to reconnect Supabase when there is no token", async () => {
    m.token = null
    expect((await request(app).put("/api/projects/p1/server-keys/WEATHER_KEY").set(auth).send({ value: "x" })).status).toBe(409)
  })

  it("removes a key", async () => {
    expect((await request(app).delete("/api/projects/p1/server-keys/WEATHER_KEY").set(auth)).status).toBe(200)
    expect(m.deleteSecrets).toHaveBeenCalledWith("tok", "ref1", ["WEATHER_KEY"])
  })
})
