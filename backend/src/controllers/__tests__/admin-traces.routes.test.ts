import express from "express"
import request from "supertest"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const read = vi.hoisted(() => ({
  listSessions: vi.fn(async () => ({ sessions: [], hasMore: false })),
  sessionDetail: vi.fn(async () => null),
  spanDetail: vi.fn(async () => null),
  traceStats: vi.fn(async () => ({ days: 7, rows: [], queue: { waiting: 0, bytes: 0, dropped: 0 } })),
}))
const user = vi.hoisted(() => ({ email: "" }))

vi.mock("../../services/tracing/read", () => read)
vi.mock("../../middleware/requireUser", () => ({
  requireUser: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    req.user = { id: "u1", email: user.email } as express.Request["user"]
    next()
  },
}))

const { adminTracesRouter } = await import("../../routes/admin-traces.routes")
const app = express().use("/api/admin/traces", adminTracesRouter)

beforeEach(() => vi.stubEnv("ADMIN_EMAILS", "admin@example.com"))
afterEach(() => vi.unstubAllEnvs())

describe("admin trace routes", () => {
  it.each(["/sessions", "/sessions/p1", "/spans/s1", "/stats"])("refuses %s to anyone who isn't an admin", async (path) => {
    user.email = "someone@example.com"
    await request(app).get(`/api/admin/traces${path}`).expect(403)
  })

  it("answers an admin, with search, page and days kept in range", async () => {
    user.email = "Admin@Example.com"
    await request(app).get("/api/admin/traces/sessions?q=%20shop%20&page=-2").expect(200)
    expect(read.listSessions).toHaveBeenCalledWith("shop", 1)
    await request(app).get("/api/admin/traces/stats?days=9999").expect(200)
    expect(read.traceStats).toHaveBeenCalledWith(90)
    await request(app).get("/api/admin/traces/sessions/p1").expect(404)
  })
})
