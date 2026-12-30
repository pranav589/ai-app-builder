import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const m = vi.hoisted(() => {
  Object.assign(process.env, {
    COOKIE_DOMAIN: "example.com",
    FRONTEND_URL: "https://example.com",
    SECRETS_ENCRYPTION_KEY: "a".repeat(64),
    GITHUB_CLIENT_ID: "gh",
    GITHUB_CLIENT_SECRET: "gh-secret",
    GITHUB_REDIRECT_URI: "https://app.example.com/api/github/callback",
    SUPABASE_OAUTH_CLIENT_ID: "sb",
    SUPABASE_OAUTH_CLIENT_SECRET: "sb-secret",
    SUPABASE_OAUTH_REDIRECT_URI: "https://app.example.com/api/backend-providers/supabase/callback",
  })
  return { getCurrentUser: vi.fn() }
})

vi.mock("../../services/current-user", async (orig) => ({ ...(await orig<typeof import("../../services/current-user")>()), getCurrentUser: m.getCurrentUser }))
vi.mock("@/db", async (orig) => ({
  ...(await orig<typeof import("@/db")>()),
  db: { select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) },
}))

const { app } = await import("../../index")

const auth = { Authorization: "Bearer token" }

beforeEach(() => {
  m.getCurrentUser.mockResolvedValue({ id: "u1" })
})

// Connecting starts on the site and the OAuth callback is on app.<domain>, so a host-only cookie never gets there.
describe.each([
  ["GitHub", "/api/github", "gh_connect"],
  ["Supabase", "/api/backend-providers/supabase", "backend_connect"],
])("%s connect cookie", (_name, base, cookieName) => {
  const cookieOf = (res: request.Response) => ((res.headers["set-cookie"] ?? []) as unknown as string[]).find((c) => c.startsWith(`${cookieName}=`))

  it("is shared across the site's subdomains, and cleared there too", async () => {
    const start = await request(app).get(`${base}/connect?from=integrations&reconnect=1`).set(auth)
    expect(start.status).toBe(303)
    const cookie = cookieOf(start)
    expect(cookie).toContain("Domain=example.com")

    const state = new URL(start.headers.location).searchParams.get("state")
    const back = await request(app).get(`${base}/callback?error=access_denied&state=${state}`).set({ ...auth, Cookie: cookie!.split(";")[0] })
    expect(back.headers.location).toMatch(/^https:\/\/example\.com\/integrations\?.*reason=denied/)
    expect(cookieOf(back)).toContain("Domain=example.com")
  })
})
