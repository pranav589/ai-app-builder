import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const m = vi.hoisted(() => ({ getCurrentUser: vi.fn(), getProjectStatusForUser: vi.fn(), record: vi.fn(), list: vi.fn(), clear: vi.fn() }))

vi.mock("../../services/current-user", async (orig) => ({ ...(await orig<typeof import("../../services/current-user")>()), getCurrentUser: m.getCurrentUser }))
vi.mock("@/db/projects", async (orig) => ({ ...(await orig<typeof import("@/db/projects")>()), getProjectStatusForUser: m.getProjectStatusForUser }))
vi.mock("../../services/device/errors", async (orig) => ({ ...(await orig<typeof import("../../services/device/errors")>()), recordDeviceError: m.record, listDeviceErrors: m.list, clearDeviceErrors: m.clear }))

const { app } = await import("../../index")
const auth = { Authorization: "Bearer token" }

beforeEach(() => {
  m.getCurrentUser.mockResolvedValue({ id: "u1" })
  m.getProjectStatusForUser.mockReset().mockResolvedValue({ id: "p1", status: null, previewScreens: null })
  m.record.mockReset().mockResolvedValue(true)
  m.list.mockReset().mockResolvedValue([])
  m.clear.mockReset().mockResolvedValue(undefined)
})

describe("POST /api/device/:projectId/errors (the phone)", () => {
  it("takes a report with no login and answers 204", async () => {
    const res = await request(app).post("/api/device/p1/errors").send({ message: "boom", source: "global", fatal: true })
    expect(res.status).toBe(204)
    expect(m.record).toHaveBeenCalledWith("p1", expect.objectContaining({ message: "boom", fatal: true }))
  })

  it("answers 400 to something that isn't a report, and 404 for a project we don't have", async () => {
    expect((await request(app).post("/api/device/p1/errors").send({ nope: 1 })).status).toBe(400)
    m.record.mockResolvedValueOnce(false)
    expect((await request(app).post("/api/device/ghost/errors").send({ message: "boom" })).status).toBe(404)
  })

  it("refuses a body over the route's small limit", async () => {
    const res = await request(app).post("/api/device/p1/errors").send({ message: "x".repeat(40_000) })
    expect(res.status).toBe(413)
    expect(m.record).not.toHaveBeenCalled()
  })
})

describe("/api/projects/:projectId/device-errors (the owner)", () => {
  it("lists a project's errors for its owner", async () => {
    m.list.mockResolvedValueOnce([{ id: 1, message: "boom" }])
    const res = await request(app).get("/api/projects/p1/device-errors").set(auth)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ errors: [{ id: 1, message: "boom" }] })
    expect(m.list).toHaveBeenCalledWith("p1")
  })

  it("answers 401 signed out and 404 for someone else's project, without reading the list", async () => {
    expect((await request(app).get("/api/projects/p1/device-errors")).status).toBe(401)
    m.getProjectStatusForUser.mockResolvedValueOnce(null)
    expect((await request(app).get("/api/projects/p1/device-errors").set(auth)).status).toBe(404)
    expect(m.list).not.toHaveBeenCalled()
  })

  it("clears everything, or one error with ?id=", async () => {
    await request(app).delete("/api/projects/p1/device-errors").set(auth)
    expect(m.clear).toHaveBeenLastCalledWith("p1", undefined)
    await request(app).delete("/api/projects/p1/device-errors?id=7").set(auth)
    expect(m.clear).toHaveBeenLastCalledWith("p1", 7)
  })
})
