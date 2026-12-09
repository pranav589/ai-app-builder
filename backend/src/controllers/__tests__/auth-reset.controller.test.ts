import { createHash } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const sendPasswordReset = vi.hoisted(() => vi.fn())
const resetPassword = vi.hoisted(() => vi.fn())
const ensureUser = vi.hoisted(() => vi.fn())
vi.mock("../../services/identity", async (importActual) => ({
  ...(await importActual<typeof import("../../services/identity")>()),
  identity: { sendPasswordReset, resetPassword, signIn: vi.fn(), signUp: vi.fn(), getSessionUser: vi.fn(), signOut: vi.fn() },
}))
vi.mock("../../services/users", async (importActual) => ({
  ...(await importActual<typeof import("../../services/users")>()),
  ensureUser,
}))

const { app } = await import("../../index")
const { IdentityError } = await import("../../services/identity")

beforeEach(() => {
  sendPasswordReset.mockReset()
  resetPassword.mockReset()
  ensureUser.mockReset()
})

// Each test uses its own IP and address so the in-memory limiters of the others don't leak in.
const forgot = (ip: string) => request(app).post("/api/auth/forgot").set("X-Forwarded-For", ip)
const cookieOf = (res: request.Response, name: string) =>
  (res.headers["set-cookie"] as unknown as string[] | undefined)?.find((c) => c.startsWith(`${name}=`))

describe("POST /api/auth/forgot", () => {
  it("emails a link bound to a PKCE challenge whose verifier stays in an httpOnly cookie", async () => {
    sendPasswordReset.mockResolvedValueOnce(undefined)
    const res = await forgot("10.1.0.1").send({ email: "Ada@Example.com" })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })

    const cookie = cookieOf(res, "reset_verifier")!
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/Path=\/api\/auth/)
    const verifier = cookie.split(";")[0].slice("reset_verifier=".length)
    expect(sendPasswordReset).toHaveBeenCalledWith(
      "ada@example.com",
      "http://localhost:3000/auth/reset",
      createHash("sha256").update(verifier).digest("base64url")
    )
  })

  it("rejects a malformed address without calling the provider", async () => {
    const res = await forgot("10.1.0.2").send({ email: "nope" })
    expect(res.status).toBe(400)
    expect(res.body.fieldErrors.email).toBeDefined()
    expect(sendPasswordReset).not.toHaveBeenCalled()
  })

  it("answers the same 200 when the provider refuses the address, so it never shows whether an account exists", async () => {
    sendPasswordReset.mockRejectedValueOnce(new IdentityError("User not found", 400))
    const res = await forgot("10.1.0.3").send({ email: "ghost@example.com" })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })
  })

  it("keeps the verifier of the last email that went out when a later request is refused (e.g. Supabase's one-per-minute limit)", async () => {
    sendPasswordReset.mockRejectedValueOnce(new IdentityError("For security purposes, you can only request this once every 60 seconds", 429))
    const res = await forgot("10.1.0.7").send({ email: "throttled@example.com" })
    expect(res.status).toBe(200)
    expect(cookieOf(res, "reset_verifier")).toBeUndefined()
  })

  it("reports an outage instead of pretending the email went out", async () => {
    sendPasswordReset.mockRejectedValueOnce(new IdentityError("Couldn't reach the sign-in service. Try again.", 503))
    const res = await forgot("10.1.0.4").send({ email: "ada4@example.com" })
    expect(res.status).toBe(503)
  })

  it("sends at most three emails an hour to one address, still answering 200", async () => {
    sendPasswordReset.mockResolvedValue(undefined)
    for (let i = 0; i < 5; i++) expect((await forgot("10.1.0.5").send({ email: "bomb@example.com" })).status).toBe(200)
    expect(sendPasswordReset).toHaveBeenCalledTimes(3)
  })

  it("stops a network after ten requests an hour", async () => {
    sendPasswordReset.mockResolvedValue(undefined)
    for (let i = 0; i < 10; i++) expect((await forgot("10.1.0.6").send({ email: `u${i}@example.com` })).status).toBe(200)
    expect((await forgot("10.1.0.6").send({ email: "u11@example.com" })).status).toBe(429)
  })
})

describe("POST /api/auth/reset", () => {
  const reset = () => request(app).post("/api/auth/reset")

  it("redeems the code with this browser's verifier, sets our session cookie and clears the verifier", async () => {
    resetPassword.mockResolvedValueOnce({ token: "new-token", user: { id: "u1", email: "a@b.c" } })
    ensureUser.mockResolvedValueOnce({ id: "u1", email: "a@b.c", credits: 30 })
    const res = await reset().set("Cookie", "reset_verifier=the-verifier").send({ code: "c1", password: "longenough" })

    expect(res.status).toBe(200)
    expect(res.body.user.id).toBe("u1")
    expect(resetPassword).toHaveBeenCalledWith("c1", "the-verifier", "longenough")
    expect(cookieOf(res, "anything_session")).toBeDefined()
    expect(cookieOf(res, "reset_verifier")).toMatch(/Expires=Thu, 01 Jan 1970/)
  })

  it("refuses a weak password without spending the verifier", async () => {
    const res = await reset().set("Cookie", "reset_verifier=v").send({ code: "c1", password: "short" })
    expect(res.status).toBe(400)
    expect(res.body.fieldErrors.password).toBeDefined()
    expect(resetPassword).not.toHaveBeenCalled()
    expect(cookieOf(res, "reset_verifier")).toBeUndefined()
  })

  it("refuses a link opened in another browser (no verifier cookie)", async () => {
    const res = await reset().send({ code: "c1", password: "longenough" })
    expect(res.status).toBe(400)
    expect(resetPassword).not.toHaveBeenCalled()
  })

  it("passes on the provider's refusal of an expired or used code", async () => {
    resetPassword.mockRejectedValueOnce(new IdentityError("Email link is invalid or has expired", 400))
    const res = await reset().set("Cookie", "reset_verifier=v").send({ code: "old", password: "longenough" })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/invalid or has expired/)
  })
})
