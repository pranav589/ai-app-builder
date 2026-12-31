import { createHash } from "node:crypto"
import { getTableName, type Table } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const m = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  rows: {} as Record<string, unknown[]>,
  writes: [] as [string, string, unknown][],
  create: vi.fn(),
  charge: vi.fn(),
  listSecretNames: vi.fn(),
  setSecrets: vi.fn(),
  deleteSecrets: vi.fn(),
}))

vi.mock("../../services/current-user", async (orig) => ({ ...(await orig<typeof import("../../services/current-user")>()), getCurrentUser: m.getCurrentUser }))
vi.mock("@/db/projects", async (orig) => ({ ...(await orig<typeof import("@/db/projects")>()), getProjectStatusForUser: async () => ({ id: "p1" }) }))
// A table-aware stand-in: reads answer the rows set per table, writes are recorded as [kind, table, values].
vi.mock("@/db", async (orig) => {
  const name = (t: Table) => getTableName(t)
  const read = (t: Table) => {
    const chain = { innerJoin: () => chain, leftJoin: () => chain, where: () => chain, limit: async () => m.rows[name(t)] ?? [] }
    return chain
  }
  const settled = (kind: string, t: Table, v: unknown) => {
    m.writes.push([kind, name(t), v])
    return Object.assign(Promise.resolve(), { onConflictDoUpdate: async () => undefined })
  }
  return {
    ...(await orig<typeof import("@/db")>()),
    db: {
      select: () => ({ from: read }),
      insert: (t: Table) => ({ values: (v: unknown) => settled("insert", t, v) }),
      update: (t: Table) => ({ set: (v: unknown) => ({ where: () => settled("update", t, v) }) }),
      delete: (t: Table) => ({ where: () => settled("delete", t, null) }),
    },
  }
})
vi.mock("../../services/agent/config", async (orig) => ({
  ...(await orig<typeof import("../../services/agent/config")>()),
  gatewayClient: () => ({ chat: { completions: { create: m.create } } }),
  getFastModel: () => "fast-model",
}))
vi.mock("../../services/credits/credits.service", async (orig) => ({ ...(await orig<typeof import("../../services/credits/credits.service")>()), chargeAppAi: m.charge }))
vi.mock("../../services/app-backend/app-backend", async (orig) => ({
  ...(await orig<typeof import("../../services/app-backend/app-backend")>()),
  getBackend: async () => ({ provider: "supabase", status: "ready", externalProjectId: "ref1" }),
}))
vi.mock("../../services/app-backend/supabase/connect", async (orig) => ({ ...(await orig<typeof import("../../services/app-backend/supabase/connect")>()), getAccessToken: async () => "tok", markRevoked: vi.fn() }))
vi.mock("../../services/app-backend/supabase/management", async (orig) => ({
  ...(await orig<typeof import("../../services/app-backend/supabase/management")>()),
  listSecretNames: m.listSecretNames,
  setSecrets: m.setSecrets,
  deleteSecrets: m.deleteSecrets,
}))

const { app } = await import("../../index")

const TOKEN = "app-token"
const hash = (t: string) => createHash("sha256").update(t).digest("hex")
const today = new Date().toISOString().slice(0, 10)
const access = (over: Record<string, unknown> = {}) => ({ tokenHash: hash(TOKEN), dailyCap: 20, day: today, spentToday: 3, userId: "u1", credits: 50, owed: 0, ...over })
const ask = (body: object, token = TOKEN) => request(app).post("/api/app-ai/p1").set("authorization", `Bearer ${token}`).send(body)
const CHAT = { messages: [{ role: "system", content: "You are a coach." }, { role: "user", content: "Plan my week" }] }
const PHOTO = { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } }

const doc = { v: 2, screens: [], backend: { provider: "supabase", direct: true }, manifest: { server: { ai: { tasks: {}, chats: { coach: { label: "Coach", instructions: "You are a running coach.", images: false, sample: "Run easy." } } } } } }
const auth = { Authorization: "Bearer token" }

beforeEach(() => {
  vi.clearAllMocks()
  m.getCurrentUser.mockResolvedValue({ id: "u1" })
  m.rows = { app_ai_access: [access()], projects: [{ doc }] }
  m.writes = []
  m.create.mockResolvedValue({ choices: [{ message: { content: "Run 5 km easy." } }], usage: { prompt_tokens: 20, completion_tokens: 8, cost: 0.02 } })
  m.charge.mockResolvedValue(0)
  m.listSecretNames.mockResolvedValue([])
  m.setSecrets.mockResolvedValue({})
  m.deleteSecrets.mockResolvedValue({})
  vi.stubEnv("PUBLIC_API_URL", "https://api.tendril.example")
})
afterEach(() => vi.unstubAllEnvs())

describe("Tendril's AI for an app's server", () => {
  it("answers with the platform's fast model, records the call and bills the owner by its cost", async () => {
    const res = await ask({ ...CHAT, json: true, maxTokens: 400 })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ text: "Run 5 km easy." })
    expect(m.create).toHaveBeenCalledWith({ model: "fast-model", messages: CHAT.messages, max_tokens: 400, reasoning_effort: "low", response_format: { type: "json_object" } })
    expect(m.writes).toContainEqual(["insert", "llm_usage", expect.objectContaining({ agent: "app-ai", projectId: "p1", step: "app-ai", costInr: 0.02 })])
    expect(m.charge).toHaveBeenCalledWith("p1", "u1", 0.02, today)
  })

  it("refuses a missing or wrong token without calling the model", async () => {
    expect((await request(app).post("/api/app-ai/p1").send(CHAT)).body.error).toBe("token")
    const res = await ask(CHAT, "stolen")
    expect(res.status).toBe(401)
    m.rows.app_ai_access = []
    expect((await ask(CHAT)).status).toBe(401)
    expect(m.create).not.toHaveBeenCalled()
  })

  it("stops at the daily cap, counting only today's spend, and when the owner is out of credits", async () => {
    m.rows.app_ai_access = [access({ spentToday: 20 })]
    expect(await ask(CHAT).then((r) => [r.status, r.body.error])).toEqual([429, "ai_cap"])
    m.rows.app_ai_access = [access({ spentToday: 20, day: "2026-01-01" })]
    expect((await ask(CHAT)).status).toBe(200)
    m.rows.app_ai_access = [access({ credits: 0 })]
    expect(await ask(CHAT).then((r) => [r.status, r.body.error])).toEqual([402, "no_credits"])
  })

  it("refuses requests the app's server never sends: too many photos, a photo that isn't one, a long answer", async () => {
    const photos = (n: number) => ({ messages: [{ role: "user", content: [{ type: "text", text: "What is this?" }, ...Array(n).fill(PHOTO)] }] })
    expect((await ask(photos(2))).status).toBe(200)
    expect((await ask(photos(3))).status).toBe(400)
    expect((await ask({ messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "http://x.test/a.png" } }] }] })).status).toBe(400)
    expect((await ask({ ...CHAT, maxTokens: 50_000 })).status).toBe(400)
  })

  it("says the AI didn't answer when the gateway fails, and charges nothing", async () => {
    m.create.mockRejectedValueOnce(new Error("gateway down"))
    expect(await ask(CHAT).then((r) => [r.status, r.body.error])).toEqual([502, "upstream"])
    expect(m.charge).not.toHaveBeenCalled()
  })
})

describe("a streamed answer", () => {
  const chunk = (content?: string, usage?: object) => ({ choices: content === undefined ? [] : [{ delta: { content } }], ...(usage ? { usage } : {}) })
  const events = (text: string) => text.trim().split("\n\n").map((e) => JSON.parse(e.slice(6)) as Record<string, unknown>)
  const USAGE = { prompt_tokens: 20, completion_tokens: 8, cost: 0.03 }

  it("arrives in pieces as server-sent events, and is billed by the usage that comes last", async () => {
    m.create.mockResolvedValue((async function* () { yield chunk("Run "); yield chunk(""); yield chunk("easy."); yield chunk(undefined, USAGE) })())
    const res = await ask({ ...CHAT, stream: true })
    expect(res.headers["content-type"]).toContain("text/event-stream")
    expect(events(res.text)).toEqual([{ text: "Run " }, { text: "easy." }, { done: true }])
    expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ stream: true, stream_options: { include_usage: true } }))
    expect(m.charge).toHaveBeenCalledWith("p1", "u1", 0.03, today)
  })

  it("is read to the end and billed also when the app has gone", async () => {
    let go = () => {}
    const left = new Promise<void>((r) => (go = r))
    m.create.mockResolvedValue((async function* () { yield chunk("Run "); await left; yield chunk("easy."); yield chunk(undefined, USAGE) })())
    const server = app.listen(0)
    const abort = new AbortController()
    const res = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/app-ai/p1`, { method: "POST", signal: abort.signal, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ ...CHAT, stream: true }) })
    await res.body!.getReader().read()
    abort.abort()
    await new Promise((r) => setTimeout(r, 50))
    expect(m.charge).not.toHaveBeenCalled()
    go()
    await vi.waitFor(() => expect(m.charge).toHaveBeenCalledWith("p1", "u1", 0.03, today))
    server.close()
  })

  it("says so when it breaks off, and a refusal still comes as an ordinary answer", async () => {
    m.create.mockResolvedValue((async function* () { yield chunk("Run "); throw new Error("cut") })())
    expect(events((await ask({ ...CHAT, stream: true })).text)).toEqual([{ text: "Run " }, { error: "upstream", message: expect.any(String) }])
    expect(m.charge).not.toHaveBeenCalled()
    m.create.mockRejectedValueOnce(new Error("down"))
    expect(await ask({ ...CHAT, stream: true }).then((r) => [r.status, r.body.error])).toEqual([502, "upstream"])
    m.rows.app_ai_access = [access({ credits: 0 })]
    expect(await ask({ ...CHAT, stream: true }).then((r) => [r.status, r.body.error])).toEqual([402, "no_credits"])
  })
})

describe("the app's AI settings", () => {
  it("shows which AI the app uses, from the keys set in its backend", async () => {
    const view = async () => (await request(app).get("/api/projects/p1/ai").set(auth)).body
    expect(await view()).toEqual({ declared: true, backend: "ready", provider: "Supabase", source: null, baseUrlSet: false, modelSet: false, dailyCap: 20, spentToday: 3, tendrilAvailable: true })
    m.listSecretNames.mockResolvedValue(["TENDRIL_AI_TOKEN", "TENDRIL_AI_URL"])
    expect((await view()).source).toBe("tendril")
    m.listSecretNames.mockResolvedValue(["AI_API_KEY"])
    expect((await view()).source).toBe("own")
    vi.stubEnv("PUBLIC_API_URL", "http://localhost:4000")
    expect((await view()).tendrilAvailable).toBe(false)
  })

  it("switches to Tendril's AI: a new token in the backend, only its hash here, and the own key cleared", async () => {
    m.rows.app_ai_access = []
    m.listSecretNames.mockResolvedValue(["AI_API_KEY", "AI_MODEL"])
    const res = await request(app).put("/api/projects/p1/ai").set(auth).send({ source: "tendril", dailyCap: 15 })
    expect(res.status).toBe(200)
    const [, ref, secrets] = m.setSecrets.mock.calls[0] as [string, string, { name: string; value: string }[]]
    expect(ref).toBe("ref1")
    const token = secrets.find((s) => s.name === "TENDRIL_AI_TOKEN")!.value
    expect(secrets).toContainEqual({ name: "TENDRIL_AI_URL", value: "https://api.tendril.example/api/app-ai/p1" })
    expect(m.writes).toContainEqual(["insert", "app_ai_access", { projectId: "p1", tokenHash: hash(token), dailyCap: 15 }])
    expect(m.deleteSecrets).toHaveBeenCalledWith("tok", "ref1", ["AI_API_KEY", "AI_MODEL"])
  })

  it("only changes the cap when the app already has Tendril's AI", async () => {
    m.listSecretNames.mockResolvedValue(["TENDRIL_AI_TOKEN", "TENDRIL_AI_URL"])
    await request(app).put("/api/projects/p1/ai").set(auth).send({ source: "tendril", dailyCap: 40 })
    expect(m.setSecrets).not.toHaveBeenCalled()
    expect(m.writes).toContainEqual(["update", "app_ai_access", expect.objectContaining({ dailyCap: 40 })])
  })

  it("refuses Tendril's AI when app servers can't reach this server", async () => {
    vi.stubEnv("PUBLIC_API_URL", "")
    expect((await request(app).put("/api/projects/p1/ai").set(auth).send({ source: "tendril", dailyCap: 15 })).status).toBe(409)
  })

  it("uses the creator's own provider: sets its keys, keeps a base URL left empty, clears Tendril's and revokes the token", async () => {
    m.listSecretNames.mockResolvedValue(["TENDRIL_AI_TOKEN", "TENDRIL_AI_URL", "AI_BASE_URL"])
    const res = await request(app).put("/api/projects/p1/ai").set(auth).send({ source: "own", apiKey: "sk-own", model: "gpt-4o-mini" })
    expect(res.status).toBe(200)
    expect(m.setSecrets).toHaveBeenCalledWith("tok", "ref1", [{ name: "AI_API_KEY", value: "sk-own" }, { name: "AI_MODEL", value: "gpt-4o-mini" }])
    expect(m.deleteSecrets).toHaveBeenCalledWith("tok", "ref1", ["TENDRIL_AI_TOKEN", "TENDRIL_AI_URL"])
    expect(m.writes).toContainEqual(["delete", "app_ai_access", null])
    expect(JSON.stringify(res.body)).not.toContain("sk-own")
  })

  it("wants a key the first time, and a public https base URL", async () => {
    const put = (body: object) => request(app).put("/api/projects/p1/ai").set(auth).send(body)
    expect((await put({ source: "own" })).status).toBe(400)
    expect((await put({ source: "own", apiKey: "sk", baseUrl: "http://llm.example/v1" })).body.error).toMatch(/https/)
    expect((await put({ source: "own", apiKey: "sk", baseUrl: "https://localhost/v1" })).status).toBe(400)
    expect(m.setSecrets).not.toHaveBeenCalled()
  })

  it("turns the AI off: every AI key that is set goes, and the token stops working", async () => {
    m.listSecretNames.mockResolvedValue(["TENDRIL_AI_TOKEN", "TENDRIL_AI_URL", "OTHER"])
    expect((await request(app).delete("/api/projects/p1/ai").set(auth)).status).toBe(200)
    expect(m.deleteSecrets).toHaveBeenCalledWith("tok", "ref1", ["TENDRIL_AI_TOKEN", "TENDRIL_AI_URL"])
    expect(m.writes).toContainEqual(["delete", "app_ai_access", null])
  })
})
