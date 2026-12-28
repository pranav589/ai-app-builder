import { beforeEach, describe, expect, it, vi } from "vitest"
import { serverSchema } from "@app/shared/manifest/server"
import type { BackendRow } from "../../app-backend"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import type { DataCollection } from "@app/shared/app-runtime/data-model-types"
import type { ServerConfig } from "@app/shared/manifest/server"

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
const doc = (server: ServerConfig | undefined, collections: DataCollection[] = []) =>
  ({ v: 2, screens: [], backend: { provider: "supabase", projectRef: "ref", direct: true }, manifest: server && { server }, data: { collections, settings: {}, user: { name: "A", email: "a@b.c" }, hash: "h" } }) as unknown as AppDoc
const SHOP: DataCollection[] = [
  { name: "classes", label: "Classes", fields: [{ name: "price", type: "number" }], seed: [], access: "shared" },
  { name: "bookings", label: "Bookings", fields: [{ name: "class", type: "relation", to: "classes" }, { name: "paidAt", type: "datetime" }], seed: [], access: "private", payment: { label: "Class", price: "class.price", paid: "paidAt" } },
]
const row = (serverHash: string | null) => ({ provider: "supabase", externalProjectId: "ref", serverHash }) as BackendRow

beforeEach(() => {
  m.owner = [{ userId: "owner" }]
  m.token = "tok"
  for (const f of [m.sql, m.deployFunction, m.deleteFunction, m.saveBackend]) f.mockReset()
})

describe("syncServerFunctions", () => {
  it("sets up the limit table, deploys the function and records the hash", async () => {
    await syncServerFunctions("p1", row(null), doc(server))
    expect(m.sql).toHaveBeenCalledWith(expect.stringContaining("app_api_allow"))
    expect(m.deployFunction).toHaveBeenCalledWith("tok", "ref", "app-api", expect.stringContaining("Deno.serve"))
    expect(m.saveBackend).toHaveBeenCalledWith("p1", "supabase", { serverHash: serverHash(doc(server)) })
  })

  it("does nothing when nothing changed, or nothing was ever deployed", async () => {
    await syncServerFunctions("p1", row(serverHash(doc(server))), doc(server))
    await syncServerFunctions("p1", row(null), doc(undefined))
    expect([m.deployFunction, m.deleteFunction, m.saveBackend].map((f) => f.mock.calls.length)).toEqual([0, 0, 0])
  })

  it("deploys the AI function next to the API function, and only the one the app declares", async () => {
    await syncServerFunctions("p1", row(null), doc(withAi))
    expect(m.deployFunction.mock.calls.map((c) => c[2])).toEqual(["app-api", "app-ai"])
    m.deployFunction.mockReset()
    await syncServerFunctions("p1", row(null), doc(serverSchema.parse({ ai: AI })))
    expect(m.deployFunction.mock.calls.map((c) => c[2])).toEqual(["app-ai"])
    expect(m.deleteFunction).toHaveBeenCalledWith("tok", "ref", "app-api")
    expect(m.sql).toHaveBeenCalledWith(expect.stringContaining("app_api_allow"))
  })

  it("removes the function once the app drops its APIs", async () => {
    await syncServerFunctions("p1", row(serverHash(doc(server))), doc(serverSchema.parse({})))
    expect(m.deleteFunction).toHaveBeenCalledWith("tok", "ref", "app-api")
    expect(m.saveBackend).toHaveBeenCalledWith("p1", "supabase", { serverHash: serverHash(doc(undefined)) })
  })

  it("hashes: no APIs is no server section, samples don't redeploy, AI instructions do", () => {
    expect(serverHash(doc(undefined))).toBe(serverHash(doc(serverSchema.parse({}))))
    expect(serverHash(doc(server))).not.toBe(serverHash(doc(undefined)))
    const resampled = structuredClone(server)
    resampled.apis.weather.endpoints.current.sample = { temp: 1 }
    expect(serverHash(doc(resampled))).toBe(serverHash(doc(server)))
    expect(serverHash(doc(withAi))).not.toBe(serverHash(doc(server)))
    const reworded = structuredClone(withAi)
    reworded.ai!.tasks.summarize.instructions = "Summarize the entry in one sentence."
    expect(serverHash(doc(reworded))).not.toBe(serverHash(doc(withAi)))
  })

  it("deploys the payment function for an app with payment rules, and removes it once they're gone", async () => {
    await syncServerFunctions("p1", row(null), doc(undefined, SHOP))
    expect(m.deployFunction).toHaveBeenCalledWith("tok", "ref", "app-pay", expect.stringContaining('"price"'))
    expect(m.sql).not.toHaveBeenCalled()
    const paid = serverHash(doc(undefined, SHOP))
    expect(paid).not.toBe(serverHash(doc(undefined)))
    m.deployFunction.mockReset()
    await syncServerFunctions("p1", row(paid), doc(undefined, SHOP.map(({ payment: _p, ...c }) => c)))
    expect(m.deleteFunction).toHaveBeenCalledWith("tok", "ref", "app-pay")
  })

  it("fails without the owner's Supabase token, and records nothing", async () => {
    m.token = null
    await expect(syncServerFunctions("p1", row(null), doc(server))).rejects.toThrow(/token/)
    expect(m.saveBackend).not.toHaveBeenCalled()
  })
})
