import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const m = vi.hoisted(() => ({ getCurrentUser: vi.fn(), limit: vi.fn(), readyRuntime: vi.fn() }))

vi.mock("../../services/current-user", async (orig) => ({ ...(await orig<typeof import("../../services/current-user")>()), getCurrentUser: m.getCurrentUser }))
vi.mock("../../services/device/runtime/build", async (orig) => ({ ...(await orig<typeof import("../../services/device/runtime/build")>()), readyRuntime: m.readyRuntime }))
vi.mock("@/db", async (orig) => ({
  ...(await orig<typeof import("@/db")>()),
  db: { select: () => ({ from: () => ({ where: () => ({ limit: m.limit }) }) }) },
}))

const { app } = await import("../../index")

const auth = { Authorization: "Bearer token" }
const builtScreens = [{ id: "home", name: "Home", state: "ready", path: "app/home.tsx", code: "export default function Home() { return null }" }]

beforeEach(() => {
  m.limit.mockReset()
  m.readyRuntime.mockReset().mockReturnValue({ version: "v1" })
  m.getCurrentUser.mockResolvedValue({ id: "u1" })
})

describe("GET /api/projects/:id/device-preview", () => {
  it("gives the QR's link once a screen is built", async () => {
    m.limit.mockResolvedValueOnce([{ previewScreens: builtScreens }])
    const res = await request(app).get("/api/projects/p1/device-preview").set(auth)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ manifestUrl: expect.stringMatching(/^exp:\/\/.+\/api\/device\/p1\/manifest$/) })
  })

  it("says why there is no link: no screen yet, or no phone runtime on this server", async () => {
    m.limit.mockResolvedValueOnce([{ previewScreens: null }])
    expect((await request(app).get("/api/projects/p1/device-preview").set(auth)).body).toEqual({ manifestUrl: null, reason: "no_screens" })
    m.readyRuntime.mockReturnValue(null)
    m.limit.mockResolvedValueOnce([{ previewScreens: builtScreens }])
    expect((await request(app).get("/api/projects/p1/device-preview").set(auth)).body).toEqual({ manifestUrl: null, reason: "no_runtime" })
  })

  it("404s for a project the user does not own", async () => {
    m.limit.mockResolvedValueOnce([])
    expect((await request(app).get("/api/projects/p1/device-preview").set(auth)).status).toBe(404)
  })
})
