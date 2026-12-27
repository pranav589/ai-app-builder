import { beforeEach, describe, expect, it, vi } from "vitest"
import { serverSchema } from "@app/shared/manifest/server"
import type { BackendRow } from "../../app-backend"

const m = vi.hoisted(() => ({
  owner: [{ userId: "owner" }] as { userId: string | null }[],
  token: "tok" as string | null,
  sql: vi.fn(),
  deployFunction: vi.fn(),
  deleteFunction: vi.fn(),
  saveBackend: vi.fn(),
}))
vi.mock("@/db", () => {
  const chain = { from: () => chain, where: () => chain, limit: async () => m.owner }
  return { db: { select: () => chain }, projects: { id: "id", userId: "userId" } }
})
vi.mock("../../app-backend", () => ({ readEnv: () => ({}), saveBackend: m.saveBackend }))
vi.mock("../../postgres-data/pool", () => ({ withDirect: (_env: unknown, run: (sql: unknown) => unknown) => run({ unsafe: m.sql }) }))
vi.mock("../connect", () => ({ getAccessToken: async () => m.token }))
vi.mock("../management", () => ({ deployFunction: m.deployFunction, deleteFunction: m.deleteFunction }))

const { serverHash, syncServerFunctions } = await import("../server-functions")

const server = serverSchema.parse({
  secrets: { WEATHER_KEY: { label: "Weather key" } },
  apis: { weather: { label: "Weather", baseUrl: "https://api.weather.test", key: "WEATHER_KEY", auth: { in: "query", name: "appid" }, endpoints: { current: { path: "/now", sample: {} } } } },
})
const AI = { tasks: { summarize: { label: "Summary", instructions: "Summarize the entry in two sentences.", input: { entry: "text" }, sample: { summary: "A calm day." } } } }
const withAi = serverSchema.parse({ ...server, ai: AI })
const row = (serverHash: string | null) => ({ provider: "supabase", externalProjectId: "ref", serverHash }) as BackendRow

beforeEach(() => {
  m.owner = [{ userId: "owner" }]
  m.token = "tok"
  for (const f of [m.sql, m.deployFunction, m.deleteFunction, m.saveBackend]) f.mockReset()
})

describe("syncServerFunctions", () => {
  it("sets up the limit table, deploys the function and records the hash", async () => {
    await syncServerFunctions("p1", row(null), server)
    expect(m.sql).toHaveBeenCalledWith(expect.stringContaining("app_api_allow"))
    expect(m.deployFunction).toHaveBeenCalledWith("tok", "ref", "app-api", expect.stringContaining("Deno.serve"))
    expect(m.saveBackend).toHaveBeenCalledWith("p1", "supabase", { serverHash: serverHash(server) })
  })

  it("does nothing when nothing changed, or nothing was ever deployed", async () => {
    await syncServerFunctions("p1", row(serverHash(server)), server)
    await syncServerFunctions("p1", row(null), undefined)
    expect([m.deployFunction, m.deleteFunction, m.saveBackend].map((f) => f.mock.calls.length)).toEqual([0, 0, 0])
  })

  it("deploys the AI function next to the API function, and only the one the app declares", async () => {
    await syncServerFunctions("p1", row(null), withAi)
    expect(m.deployFunction.mock.calls.map((c) => c[2])).toEqual(["app-api", "app-ai"])
    m.deployFunction.mockReset()
    await syncServerFunctions("p1", row(null), serverSchema.parse({ ai: AI }))
    expect(m.deployFunction.mock.calls.map((c) => c[2])).toEqual(["app-ai"])
    expect(m.deleteFunction).toHaveBeenCalledWith("tok", "ref", "app-api")
    expect(m.sql).toHaveBeenCalledWith(expect.stringContaining("app_api_allow"))
  })

  it("removes the function once the app drops its APIs", async () => {
    await syncServerFunctions("p1", row(serverHash(server)), serverSchema.parse({}))
    expect(m.deleteFunction).toHaveBeenCalledWith("tok", "ref", "app-api")
    expect(m.saveBackend).toHaveBeenCalledWith("p1", "supabase", { serverHash: serverHash(undefined) })
  })

  it("hashes: no APIs is no server section, samples don't redeploy, AI instructions do", () => {
    expect(serverHash(undefined)).toBe(serverHash(serverSchema.parse({})))
    expect(serverHash(server)).not.toBe(serverHash(undefined))
    const resampled = structuredClone(server)
    resampled.apis.weather.endpoints.current.sample = { temp: 1 }
    expect(serverHash(resampled)).toBe(serverHash(server))
    expect(serverHash(withAi)).not.toBe(serverHash(server))
    const reworded = structuredClone(withAi)
    reworded.ai!.tasks.summarize.instructions = "Summarize the entry in one sentence."
    expect(serverHash(reworded)).not.toBe(serverHash(withAi))
  })

  it("fails without the owner's Supabase token, and records nothing", async () => {
    m.token = null
    await expect(syncServerFunctions("p1", row(null), server)).rejects.toThrow(/token/)
    expect(m.saveBackend).not.toHaveBeenCalled()
  })
})
