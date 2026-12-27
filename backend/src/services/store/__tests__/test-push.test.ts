import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  selects: [] as unknown[][],
  backend: null as Record<string, unknown> | null,
  tokens: [] as { token: string }[],
  tokenQuery: vi.fn(),
}))

vi.mock("@/db", async (orig) => {
  const actual = await orig<typeof import("@/db")>()
  const chain = { from: () => chain, where: () => chain, limit: async () => m.selects.shift() ?? [] }
  return { ...actual, db: { select: () => chain } }
})
vi.mock("../../app-backend/app-backend", () => ({ getBackend: async () => m.backend, readEnv: () => ({}) }))
vi.mock("../../app-backend/postgres-data/pool", () => ({
  appSql: () => (strings: TemplateStringsArray, ...values: unknown[]) => {
    m.tokenQuery(strings.join("?"), values)
    return Promise.resolve(m.tokens)
  },
}))

const { sendTestPush } = await import("../test-push")

const direct = { previewScreens: { v: 2, screens: [], backend: { provider: "supabase", projectRef: "abc", direct: true } } }
/** identity, then project, then user, in the order the service reads them. */
const rows = (easProjectId: string | null) => [[{ easProjectId }], [direct], [{ email: "Asha@x.dev" }]]

function expoAnswers(...answers: unknown[]) {
  const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ data: answers.shift() }) }))
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

beforeEach(() => {
  vi.useFakeTimers()
  m.backend = { provider: "supabase" }
  m.tokens = [{ token: "ExponentPushToken[a]" }]
  m.tokenQuery.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const run = async () => {
  const done = sendTestPush("p1", "u1").then((v) => ({ ok: v }), (e: Error) => ({ error: e.message }))
  await vi.runAllTimersAsync()
  return done
}

describe("sendTestPush", () => {
  it("sends to the creator's phones of the published app and reports how many", async () => {
    m.selects = rows("eas-1")
    const fetchMock = expoAnswers([{ status: "ok", id: "r1" }], { r1: { status: "ok" } })
    expect(await run()).toEqual({ ok: { sent: 1 } })
    expect(m.tokenQuery).toHaveBeenCalledWith(expect.stringContaining("t.expo_project = ?"), ["eas-1", "Asha@x.dev"])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("asks for a build first, and for a signed-in phone when there is none", async () => {
    m.selects = rows(null)
    expect(await run()).toEqual({ error: expect.stringMatching(/Build the Android app first/) })
    m.selects = rows("eas-1")
    m.tokens = []
    expect(await run()).toEqual({ error: expect.stringMatching(/sign in with Asha@x.dev/) })
  })

  it("explains Firebase problems from the ticket and from the receipt", async () => {
    m.selects = rows("eas-1")
    expoAnswers([{ status: "error", details: { error: "InvalidCredentials" } }])
    expect(await run()).toEqual({ error: expect.stringMatching(/no working Firebase key/) })
    m.selects = rows("eas-1")
    expoAnswers([{ status: "ok", id: "r1" }], { r1: { status: "error", details: { error: "MismatchSenderId" } } })
    expect(await run()).toEqual({ error: expect.stringMatching(/different Firebase projects/) })
  })

  it("needs a backend of the app's own that sends pushes", async () => {
    m.selects = [[{ easProjectId: "eas-1" }], [{ previewScreens: { v: 2, screens: [], backend: { provider: "local" } } }], [{ email: "a@x.dev" }]]
    expect(await run()).toEqual({ error: expect.stringMatching(/backend that sends pushes/) })
  })
})
