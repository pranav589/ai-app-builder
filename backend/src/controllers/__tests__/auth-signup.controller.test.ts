import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const signUp = vi.hoisted(() => vi.fn())
vi.mock("../../services/identity", async (importActual) => ({
  ...(await importActual<typeof import("../../services/identity")>()),
  identity: { signUp, signIn: vi.fn(), getSessionUser: vi.fn(), signOut: vi.fn() },
}))

const { app } = await import("../../index")

const body = { name: "Ada", email: "ada@example.com", password: "longenough" }
// Each test uses its own address so the per-IP counter from the others doesn't leak in.
const fromIp = (ip: string) => request(app).post("/api/auth/sign-up").set("X-Forwarded-For", ip)

beforeEach(() => signUp.mockReset())

describe("POST /api/auth/sign-up guards", () => {
  it("answers 202 and sets no cookie when the email still has to be confirmed", async () => {
    signUp.mockResolvedValueOnce({ confirmationSent: true })
    const res = await fromIp("10.0.0.1").send(body)
    expect(res.status).toBe(202)
    expect(res.body).toEqual({ confirmationSent: true })
    expect(res.headers["set-cookie"]).toBeUndefined()
  })

  it("refuses a disposable address before calling the identity provider", async () => {
    const res = await fromIp("10.0.0.2").send({ ...body, email: "x@mailinator.com" })
    expect(res.status).toBe(400)
    expect(res.body.fieldErrors.email).toBeDefined()
    expect(signUp).not.toHaveBeenCalled()
  })

  it("stops a network after five sign-ups in an hour", async () => {
    signUp.mockResolvedValue({ confirmationSent: true })
    for (let i = 0; i < 5; i++) expect((await fromIp("10.0.0.3").send(body)).status).toBe(202)
    const sixth = await fromIp("10.0.0.3").send(body)
    expect(sixth.status).toBe(429)
    expect(signUp).toHaveBeenCalledTimes(5)
    // Another network is unaffected.
    expect((await fromIp("10.0.0.4").send(body)).status).toBe(202)
  })
})
