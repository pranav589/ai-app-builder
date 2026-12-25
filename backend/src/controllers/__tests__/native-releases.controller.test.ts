import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const finishBuild = vi.fn()
vi.mock("../../services/native-releases/releases", async (orig) => ({
  ...(await orig<typeof import("../../services/native-releases/releases")>()),
  finishBuild: (...a: unknown[]) => finishBuild(...a),
}))

const { app } = await import("../../index")

beforeEach(() => {
  finishBuild.mockReset()
  process.env.NATIVE_RELEASE_SECRET = "s3cret"
})

describe("POST /api/native-releases/callback", () => {
  it("refuses a call without the shared secret", async () => {
    const res = await request(app).post("/api/native-releases/callback").send({ since: 6, ok: true })
    expect(res.status).toBe(401)
    expect(finishBuild).not.toHaveBeenCalled()
  })

  it("refuses a wrong secret", async () => {
    const res = await request(app).post("/api/native-releases/callback").set("Authorization", "Bearer nope").send({ since: 6, ok: true })
    expect(res.status).toBe(401)
  })

  it("records the outcome of a build", async () => {
    const res = await request(app).post("/api/native-releases/callback").set("Authorization", "Bearer s3cret").send({ since: 6, ok: false })
    expect(res.status).toBe(200)
    expect(finishBuild).toHaveBeenCalledWith(6, false)
  })

  it("rejects a body without the version", async () => {
    const res = await request(app).post("/api/native-releases/callback").set("Authorization", "Bearer s3cret").send({ ok: true })
    expect(res.status).toBe(400)
  })
})

describe("the admin routes", () => {
  it("need a signed-in user", async () => {
    expect((await request(app).get("/api/native-releases")).status).toBe(401)
  })
})
