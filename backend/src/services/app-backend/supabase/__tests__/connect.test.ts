import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const store = vi.hoisted(() => ({
  saveConnection: vi.fn(),
  getConnection: vi.fn(),
  hasConnection: vi.fn(),
  markRevoked: vi.fn(),
  forgetConnection: vi.fn(),
}))
vi.mock("../../connections", () => store)
vi.mock("@/lib/crypto/secret-box", () => ({ hasSecretKey: () => true, sign: (p: string) => `${p}.${Buffer.from(p).toString("base64url").padEnd(43, "x")}` }))

const { authorizeUrl, completeConnect, getAccessToken, hasConnection } = await import("../connect")

const tokenReply = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }))

beforeEach(() => {
  process.env.SUPABASE_OAUTH_CLIENT_ID = "cid"
  process.env.SUPABASE_OAUTH_CLIENT_SECRET = "secret"
  process.env.NEXT_PUBLIC_APP_URL = "https://builder.example"
  vi.clearAllMocks()
})
afterEach(() => vi.unstubAllGlobals())

describe("supabase connect", () => {
  it("builds the authorize url with our redirect and state", () => {
    const u = new URL(authorizeUrl("st"))
    expect(u.origin + u.pathname).toBe("https://api.supabase.com/v1/oauth/authorize")
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: "cid",
      redirect_uri: "https://builder.example/api/backend-providers/supabase/callback",
      response_type: "code",
      state: "st",
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: "S256",
    })
  })

  it("exchanges the code with basic auth and stores tokens with their expiry", async () => {
    const fetchMock = tokenReply(200, { access_token: "a", refresh_token: "r", expires_in: 3600 })
    vi.stubGlobal("fetch", fetchMock)
    await completeConnect("u1", "code1", "st")
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe(`Basic ${Buffer.from("cid:secret").toString("base64")}`)
    expect(store.saveConnection).toHaveBeenCalledWith("u1", "supabase", expect.objectContaining({ accessToken: "a", refreshToken: "r", expiresAt: expect.any(Date) }))
    // The verifier sent now must hash to the challenge sent at authorize time.
    const verifier = String(fetchMock.mock.calls[0][1].body.get("code_verifier"))
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(new URL(authorizeUrl("st")).searchParams.get("code_challenge"))
  })

  it("fails a rejected code with a ConnectError carrying the provider reason", async () => {
    vi.stubGlobal("fetch", tokenReply(400, { error: "invalid_grant" }))
    await expect(completeConnect("u1", "bad", "st")).rejects.toMatchObject({ code: "invalid_grant" })
  })

  it("returns a fresh token as is, without refreshing", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    store.getConnection.mockResolvedValue({ accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() + 3_600_000), meta: {} })
    expect(await getAccessToken("u1")).toBe("a")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("refreshes an expiring token and keeps the old refresh token when none is sent back", async () => {
    vi.stubGlobal("fetch", tokenReply(200, { access_token: "a2", expires_in: 3600 }))
    store.getConnection.mockResolvedValue({ accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() + 1000), meta: {} })
    expect(await getAccessToken("u1")).toBe("a2")
    expect(store.saveConnection).toHaveBeenCalledWith("u1", "supabase", expect.objectContaining({ accessToken: "a2", refreshToken: "r" }))
  })

  const expired = { accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() - 1000), meta: {} }

  it("marks the link revoked when the refresh token is rejected", async () => {
    store.getConnection.mockResolvedValue(expired)
    // What Supabase really answers for a token it doesn't know, and OAuth's own form.
    for (const reply of [tokenReply(404, { message: "No such refresh token found" }), tokenReply(400, { error: "invalid_grant" })]) {
      store.markRevoked.mockClear()
      vi.stubGlobal("fetch", reply)
      expect(await getAccessToken("u1")).toBeNull()
      expect(store.markRevoked).toHaveBeenCalledWith("u1", "supabase")
    }
  })

  it("keeps the link when Supabase is down or our own client credentials are wrong", async () => {
    store.getConnection.mockResolvedValue(expired)
    for (const status of [500, 403, 422]) {
      vi.stubGlobal("fetch", tokenReply(status, { message: "no" }))
      expect(await getAccessToken("u1")).toBeNull()
    }
    expect(store.markRevoked).not.toHaveBeenCalled()
  })

  it("refreshes once for callers at the same time, since the refresh token works only once", async () => {
    const fetchMock = tokenReply(200, { access_token: "a2", refresh_token: "r2", expires_in: 3600 })
    vi.stubGlobal("fetch", fetchMock)
    store.getConnection.mockResolvedValue(expired)
    expect(await Promise.all([getAccessToken("u1"), getAccessToken("u1")])).toEqual(["a2", "a2"])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("tries an expired link before calling it connected", async () => {
    let active = true
    store.getConnection.mockResolvedValue(expired)
    store.hasConnection.mockImplementation(async () => active)
    store.markRevoked.mockImplementation(async () => void (active = false))
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")))
    expect(await hasConnection("u1")).toBe(true)
    vi.stubGlobal("fetch", tokenReply(404, { message: "No such refresh token found" }))
    expect(await hasConnection("u1")).toBe(false)
  })
})
