import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const signInWithToken = vi.hoisted(() => vi.fn())
const ensureUser = vi.hoisted(() => vi.fn())
vi.mock("../../services/identity", async (importActual) => ({
  ...(await importActual<typeof import("../../services/identity")>()),
  identity: {
    oauthUrl: (provider: string, redirectTo: string) => `https://auth.test/authorize?provider=${provider}&redirect_to=${redirectTo}`,
    signInWithToken,
    signIn: vi.fn(),
    signUp: vi.fn(),
    getSessionUser: vi.fn(),
    signOut: vi.fn(),
  },
}))
vi.mock("../../services/users", () => ({ ensureUser }))

const { app } = await import("../../index")
const { IdentityError } = await import("../../services/identity")

beforeEach(() => {
  signInWithToken.mockReset()
  ensureUser.mockReset()
})

describe("Google sign-in", () => {
  it("GET /api/auth/google sends the browser to the provider, coming back to the app's callback page", async () => {
    const res = await request(app).get("/api/auth/google")
    expect(res.status).toBe(302)
    expect(res.headers.location).toBe("https://auth.test/authorize?provider=google&redirect_to=http://localhost:3000/auth/callback")
  })

  it("GET /api/auth/github does the same for GitHub", async () => {
    const res = await request(app).get("/api/auth/github")
    expect(res.status).toBe(302)
    expect(res.headers.location).toBe("https://auth.test/authorize?provider=github&redirect_to=http://localhost:3000/auth/callback")
  })

  it("POST /api/auth/oauth turns the token into our session cookie and the user", async () => {
    const authUser = { id: "g1", email: "g@b.c", name: "Grace" }
    signInWithToken.mockResolvedValueOnce({ token: "our-token", user: authUser })
    ensureUser.mockResolvedValueOnce({ id: "g1", name: "Grace", email: "g@b.c", credits: 30 })

    const res = await request(app).post("/api/auth/oauth").send({ accessToken: "from-browser" })

    expect(res.status).toBe(200)
    expect(res.body.user.credits).toBe(30)
    expect(signInWithToken).toHaveBeenCalledWith("from-browser")
    expect(ensureUser).toHaveBeenCalledWith(authUser)
    expect(String(res.headers["set-cookie"])).toContain("our-token")
  })

  it("rejects a missing token without calling the provider", async () => {
    const res = await request(app).post("/api/auth/oauth").send({})
    expect(res.status).toBe(400)
    expect(signInWithToken).not.toHaveBeenCalled()
  })

  it("passes a rejected token on as the provider's own 4xx, with no cookie", async () => {
    signInWithToken.mockRejectedValueOnce(new IdentityError("invalid JWT", 401))
    const res = await request(app).post("/api/auth/oauth").send({ accessToken: "forged" })
    expect(res.status).toBe(401)
    expect(res.headers["set-cookie"]).toBeUndefined()
    expect(ensureUser).not.toHaveBeenCalled()
  })
})
