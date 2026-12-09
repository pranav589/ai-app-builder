import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const signInWithCode = vi.hoisted(() => vi.fn())
const ensureUser = vi.hoisted(() => vi.fn())
vi.mock("../../services/identity", async (importActual) => ({
  ...(await importActual<typeof import("../../services/identity")>()),
  identity: {
    oauthUrl: (provider: string, redirectTo: string, challenge: string) => `https://auth.test/authorize?provider=${provider}&redirect_to=${redirectTo}&challenge=${challenge}`,
    signInWithCode,
    signIn: vi.fn(),
    signUp: vi.fn(),
    getSessionUser: vi.fn(),
    signOut: vi.fn(),
  },
}))
vi.mock("../../services/users", async (importActual) => ({
  ...(await importActual<typeof import("../../services/users")>()),
  ensureUser,
}))

const { app } = await import("../../index")
const { IdentityError } = await import("../../services/identity")
const users = await import("../../services/users")

beforeEach(() => {
  signInWithCode.mockReset()
  ensureUser.mockReset()
})

import { createHash } from "node:crypto"

/** Starts a sign-in the way a browser does and returns the verifier cookie it was given plus the challenge it was sent to the provider. */
async function startFlow(provider = "google") {
  const res = await request(app).get(`/api/auth/${provider}`)
  const cookie = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("oauth_verifier="))!
  const verifier = cookie.split(";")[0].slice("oauth_verifier=".length)
  return { res, cookie: cookie.split(";")[0], verifier, challenge: new URL(res.headers.location).searchParams.get("challenge") }
}

describe("Google sign-in", () => {
  it("GET /api/auth/google sends the browser to the provider with a PKCE challenge, and keeps the verifier in an httpOnly cookie", async () => {
    const { res, verifier, challenge } = await startFlow()
    expect(res.status).toBe(302)
    expect(res.headers.location).toContain("https://auth.test/authorize?provider=google&redirect_to=http://localhost:3000/auth/callback&challenge=")
    expect(verifier.length).toBeGreaterThanOrEqual(43)
    expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"))
    const cookie = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("oauth_verifier="))!
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/Path=\/api\/auth/)
  })

  it("GET /api/auth/github does the same for GitHub", async () => {
    const { res } = await startFlow("github")
    expect(res.headers.location).toContain("provider=github")
  })

  it("starts each sign-in with its own verifier", async () => {
    expect((await startFlow()).verifier).not.toBe((await startFlow()).verifier)
  })

  it("POST /api/auth/oauth redeems the code with this browser's verifier and sets our session cookie", async () => {
    const authUser = { id: "g1", email: "g@b.c", name: "Grace" }
    signInWithCode.mockResolvedValueOnce({ token: "our-token", user: authUser })
    ensureUser.mockResolvedValueOnce({ id: "g1", name: "Grace", email: "g@b.c", credits: 30 })
    const { cookie, verifier } = await startFlow()

    const res = await request(app).post("/api/auth/oauth").set("Cookie", cookie).send({ code: "from-browser" })

    expect(res.status).toBe(200)
    expect(res.body.user.credits).toBe(30)
    expect(signInWithCode).toHaveBeenCalledWith("from-browser", verifier)
    expect(ensureUser).toHaveBeenCalledWith(authUser, expect.any(Function))
    expect(String(res.headers["set-cookie"])).toContain("our-token")
  })

  // Login CSRF: the attacker makes a code in their own browser and gets a victim to open the callback with it. The
  // victim's browser never started that flow, so it has no verifier.
  it("refuses a code in a browser that didn't start the sign-in, without calling the provider", async () => {
    const res = await request(app).post("/api/auth/oauth").send({ code: "attackers-code" })
    expect(res.status).toBe(400)
    expect(signInWithCode).not.toHaveBeenCalled()
    expect(String(res.headers["set-cookie"] ?? "")).not.toContain("anything_session")
  })

  it("rejects a missing code without calling the provider", async () => {
    const { cookie } = await startFlow()
    const res = await request(app).post("/api/auth/oauth").set("Cookie", cookie).send({})
    expect(res.status).toBe(400)
    expect(signInWithCode).not.toHaveBeenCalled()
  })

  it("passes a rejected code on as the provider's own 4xx, with no session cookie, and spends the verifier either way", async () => {
    signInWithCode.mockRejectedValueOnce(new IdentityError("invalid flow state", 400))
    const { cookie } = await startFlow()
    const res = await request(app).post("/api/auth/oauth").set("Cookie", cookie).send({ code: "forged" })
    expect(res.status).toBe(400)
    expect(String(res.headers["set-cookie"] ?? "")).not.toContain("anything_session")
    expect(String(res.headers["set-cookie"])).toMatch(/oauth_verifier=;/)
    expect(ensureUser).not.toHaveBeenCalled()
  })
  describe("limit on new accounts per network", () => {
    const { SignupLimitError } = users
    // Like the real ensureUser: asks permission only when it would create the account.
    const asNewUser = (authUser: object, mayCreate: () => boolean) => {
      if (!mayCreate()) throw new SignupLimitError()
      return { ...authUser, credits: 30 }
    }
    const signIn = async (ip: string) => {
      signInWithCode.mockResolvedValueOnce({ token: "t", user: { id: "n", email: "n@b.c", name: null } })
      const { cookie } = await startFlow()
      return request(app).post("/api/auth/oauth").set("Cookie", cookie).set("X-Forwarded-For", ip).send({ code: "c" })
    }

    it("stops a network after five new accounts in an hour, and leaves other networks alone", async () => {
      ensureUser.mockImplementation(asNewUser)
      for (let i = 0; i < 5; i++) expect((await signIn("10.1.0.1")).status).toBe(200)
      const sixth = await signIn("10.1.0.1")
      expect(sixth.status).toBe(429)
      expect(sixth.body.error).toMatch(/Too many accounts/)
      expect(String(sixth.headers["set-cookie"] ?? "")).not.toContain("anything_session")
      expect((await signIn("10.1.0.2")).status).toBe(200)
    })

    it("never counts or refuses a returning user", async () => {
      ensureUser.mockImplementation((authUser: object) => ({ ...authUser, credits: 5 }))
      for (let i = 0; i < 8; i++) expect((await signIn("10.1.0.3")).status).toBe(200)
    })
  })
})
