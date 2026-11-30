import { afterEach, describe, expect, it, vi } from "vitest"
import { AppBackendError } from "../../contract"
import { authApi } from "../auth"

const env = { SUPABASE_URL: "https://ref.supabase.co/", SUPABASE_ANON_KEY: "anon" }
const reply = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }))
const api = () => authApi(env, "https://app.example/reset")

afterEach(() => vi.unstubAllGlobals())

describe("supabase auth", () => {
  it("signs up and returns the session token and user", async () => {
    const fetchMock = reply(200, { access_token: "tok", user: { id: "u1", email: "a@b.co", user_metadata: { name: "Ann" } } })
    vi.stubGlobal("fetch", fetchMock)
    const r = await api().signUp({ email: "a@b.co", password: "longenough" })
    expect(r).toEqual({ token: "tok", user: { id: "u1", name: "Ann", email: "a@b.co" } })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://ref.supabase.co/auth/v1/signup")
    expect(init.headers).toMatchObject({ apikey: "anon" })
    expect(JSON.parse(init.body).data.name).toBe("a")
  })

  it("rejects a short password before calling Supabase", async () => {
    const fetchMock = reply(200, {})
    vi.stubGlobal("fetch", fetchMock)
    await expect(api().signUp({ email: "a@b.co", password: "short" })).rejects.toThrow(/8 characters/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("asks the user to confirm when Supabase sends no session", async () => {
    vi.stubGlobal("fetch", reply(200, { id: "u1", email: "a@b.co" }))
    await expect(api().signUp({ email: "a@b.co", password: "longenough" })).rejects.toThrow(/confirm/)
  })

  it("passes the provider message through for a bad sign-in", async () => {
    vi.stubGlobal("fetch", reply(400, { msg: "Invalid login credentials" }))
    await expect(api().signIn({ email: "a@b.co", password: "wrongwrong" })).rejects.toMatchObject({ message: "Invalid login credentials", status: 400 })
  })

  it("treats an expired token as signed out, and no token without a call", async () => {
    const fetchMock = reply(401, { msg: "invalid JWT" })
    vi.stubGlobal("fetch", fetchMock)
    expect(await api().current("expired")).toBeNull()
    fetchMock.mockClear()
    expect(await api().current("")).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("is a 409 until the project keys are known", async () => {
    await expect(authApi({}, "x").signIn({ email: "a@b.co", password: "x" })).rejects.toBeInstanceOf(AppBackendError)
  })

  it("sends the redirect with a password reset", async () => {
    const fetchMock = reply(200, {})
    vi.stubGlobal("fetch", fetchMock)
    await api().resetPassword("a@b.co")
    expect(fetchMock.mock.calls[0][0]).toBe("https://ref.supabase.co/auth/v1/recover?redirect_to=https%3A%2F%2Fapp.example%2Freset")
  })
})
