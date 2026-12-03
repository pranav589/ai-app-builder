import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

vi.mock("../../services/current-user", async (orig) => ({
  ...(await orig<typeof import("../../services/current-user")>()),
  getCurrentUser: vi.fn().mockResolvedValue({ id: "user_test_123", email: "test@example.com" }),
}))
const listLedger = vi.hoisted(() => vi.fn())
vi.mock("../../services/credits/ledger", () => ({ listLedger }))

const { app } = await import("../../index")

const auth = { Authorization: "Bearer token" }

beforeEach(() => listLedger.mockReset().mockResolvedValue({ entries: [], nextCursor: null }))

describe("GET /api/credits/ledger", () => {
  it("needs a signed-in user", async () => {
    expect((await request(app).get("/api/credits/ledger")).status).toBe(401)
  })

  it("returns the caller's own history", async () => {
    listLedger.mockResolvedValueOnce({ entries: [{ id: 1, kind: "signup", amount: 30, projectId: null, projectName: null, createdAt: "2026-12-03T10:00:00.000Z" }], nextCursor: null })
    const res = await request(app).get("/api/credits/ledger").set(auth)
    expect(res.status).toBe(200)
    expect(res.body.entries[0].amount).toBe(30)
    expect(listLedger).toHaveBeenCalledWith("user_test_123", { before: undefined, limit: undefined })
  })

  it("passes a valid cursor and limit, and ignores junk", async () => {
    await request(app).get("/api/credits/ledger?cursor=40&limit=10").set(auth)
    expect(listLedger).toHaveBeenLastCalledWith("user_test_123", { before: 40, limit: 10 })
    await request(app).get("/api/credits/ledger?cursor=abc&limit=-3").set(auth)
    expect(listLedger).toHaveBeenLastCalledWith("user_test_123", { before: undefined, limit: undefined })
  })
})
