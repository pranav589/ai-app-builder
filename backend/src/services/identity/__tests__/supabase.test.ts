import { beforeEach, describe, expect, it, vi } from "vitest"
import { IdentityError } from "../types"

const startSession = vi.fn(async () => "cookie-token")
vi.mock("../sessions", () => ({ startSession, findSessionUser: vi.fn(), endSession: vi.fn() }))

const fetchMock = vi.fn()
vi.stubGlobal("fetch", fetchMock)
process.env.SUPABASE_URL = "https://proj.supabase.co"
process.env.SUPABASE_PUBLISHABLE_KEY = "pub-key"

const { supabaseIdentity } = await import("../supabase")

const reply = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status })
const signedIn = {
  access_token: "sb-access",
  user: { id: "u1", email: "a@b.c", user_metadata: { name: "Ada" } },
}

beforeEach(() => {
  fetchMock.mockReset()
  startSession.mockClear()
})

describe("supabaseIdentity", () => {
  it("signs in with the password grant and hands back our own session token, not Supabase's", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, signedIn)).mockResolvedValue(reply(204, null))
    const session = await supabaseIdentity.signIn({ email: "a@b.c", password: "pw" })

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://proj.supabase.co/auth/v1/token?grant_type=password")
    expect(init.headers.apikey).toBe("pub-key")
    expect(JSON.parse(init.body)).toEqual({ email: "a@b.c", password: "pw" })
    expect(session).toEqual({ token: "cookie-token", user: { id: "u1", email: "a@b.c", name: "Ada" } })
    expect(startSession).toHaveBeenCalledWith(session.user)
  })

  it("closes the Supabase session it opened, since only ours is used", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, signedIn)).mockResolvedValue(reply(204, null))
    await supabaseIdentity.signIn({ email: "a@b.c", password: "pw" })

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe("https://proj.supabase.co/auth/v1/logout?scope=local")
    expect(init.headers.authorization).toBe("Bearer sb-access")
  })

  it("sends the name as user metadata on sign-up", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, signedIn)).mockResolvedValue(reply(204, null))
    await supabaseIdentity.signUp({ name: "Ada", email: "a@b.c", password: "pw" })

    expect(fetchMock.mock.calls[0][0]).toBe("https://proj.supabase.co/auth/v1/signup")
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ email: "a@b.c", password: "pw", data: { name: "Ada" } })
  })

  it("does not sign anyone in while Supabase is waiting for email confirmation", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { id: "u1", email: "a@b.c" }))
    await expect(supabaseIdentity.signUp({ name: "Ada", email: "a@b.c", password: "pw" })).resolves.toEqual({
      confirmationSent: true,
    })
    expect(startSession).not.toHaveBeenCalled()
  })

  it("shows Supabase's message for a 4xx and keeps its error code", async () => {
    fetchMock.mockResolvedValueOnce(reply(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" }))
    await expect(supabaseIdentity.signIn({ email: "a@b.c", password: "bad" })).rejects.toMatchObject({
      status: 400,
      message: "Invalid login credentials",
      code: "invalid_credentials",
    })
  })

  it("hides the upstream message on a 5xx", async () => {
    fetchMock.mockResolvedValueOnce(reply(500, { msg: "pg: connection refused at 10.0.0.4" }))
    await expect(supabaseIdentity.signIn({ email: "a@b.c", password: "pw" })).rejects.toMatchObject({
      status: 500,
      message: "Something went wrong. Try again.",
    })
  })

  it("reports an unreachable Supabase as 503", async () => {
    fetchMock.mockRejectedValueOnce(new Error("ECONNRESET"))
    const err = await supabaseIdentity.signIn({ email: "a@b.c", password: "pw" }).catch((e) => e)
    expect(err).toBeInstanceOf(IdentityError)
    expect(err.status).toBe(503)
  })
})
