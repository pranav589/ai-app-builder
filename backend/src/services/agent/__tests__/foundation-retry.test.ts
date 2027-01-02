import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AppPlan } from "@app/shared/agent/types"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import { syncManifest } from "@app/shared/manifest/migrate"
import type { LiveRun } from "../registry"

const runWithTools = vi.fn()
vi.mock("../agents", () => ({
  getAgents: () => ({ foundation: {} }),
  heartbeat: () => ({ stop() {} }),
  runWithTools: (...args: unknown[]) => runWithTools(...args),
}))

const { buildData, buildThemes } = await import("../generation")

const plan: AppPlan = {
  appName: "Habits",
  summary: "A habit tracker.",
  targetUsers: "Anyone.",
  coreFeatures: ["Habits"],
  navigation: "One stack.",
  design: { style: "Warm", primaryColor: "#b5542d", accentColor: "#2f5d50", backgroundColor: "#faf6f0", surfaceColor: "#ffffff", textColor: "#1f1a17", cornerRadius: "soft", typography: "System" },
  screens: [{ id: "today", name: "Today", purpose: "Today's habits", keyElements: [], navigatesTo: [], presentation: "stack" }],
}
const run = { emit() {} } as unknown as LiveRun
const doc = (patch: Partial<AppDoc> = {}) => ({ v: 2, screens: [], backend: { provider: "local" }, ...patch }) as AppDoc
const answer = (args: object) => ({ toolCalls: [{ name: "set_foundation", args }] })
const habits = { data: { collections: [{ name: "habits", label: "Habits", fields: [{ name: "name", type: "string" }], seed: [{ name: "Read" }, { name: "Walk" }] }], settings: {}, user: { name: "A", email: "a@example.com" } } }

describe("a build that adds a screen or feature", () => {
  it("never changes who can use the records the app already has", async () => {
    const access = { read: "owner", create: "signedIn", update: "owner", delete: "owner" }
    const withAccess = (rule: unknown, ...more: object[]) => answer({ data: { ...habits.data, collections: [{ ...habits.data.collections[0], access: rule }, ...more] } })
    const signIn: AppPlan = { ...plan, screens: [...plan.screens, { ...plan.screens[0], id: "sign-in", name: "Sign in" }] }
    runWithTools.mockReset().mockResolvedValue(withAccess(access))
    const built = await buildData(run, signIn, doc(), null)
    expect(built.data.collections[0].access).toEqual(access)

    runWithTools.mockResolvedValue(withAccess("public", { ...habits.data.collections[0], name: "notes", label: "Notes", access: "shared" }))
    const bigger: AppPlan = { ...signIn, screens: [...signIn.screens, { ...plan.screens[0], id: "notes", name: "Notes" }] }
    const next = await buildData(run, bigger, doc({ data: built.data }), null)
    expect(next.data.collections.map((c) => c.name)).toEqual(["habits", "notes"])
    const manifest = syncManifest(doc({ data: next.data }), bigger)
    expect(next.data.collections[0].access).toEqual(access)
    expect(manifest.collections.habits.access).toEqual(access)
  })
})

describe("what people see each other do", () => {
  const tracked: AppPlan = { ...plan, together: ["The customer sees the courier's position move"] }
  const parcels = (rules: object) => answer({ data: { ...habits.data, collections: [{ name: "parcels", label: "Parcels", fields: [{ name: "code", type: "string" }], seed: [{ code: "A" }, { code: "B" }], ...rules }] } })
  const live = parcels({ access: { read: "signedIn", create: "signedIn", update: "owner", delete: "owner" }, room: { events: { position: { latitude: "number", longitude: "number" } } } })
  const schemaCalls = () => runWithTools.mock.calls.map((c) => String(c[1]))

  it("is asked for again when nothing in the data model is live", async () => {
    runWithTools.mockReset().mockResolvedValueOnce(parcels({ access: "private" })).mockResolvedValue(live)
    const { data } = await buildData(run, tracked, doc(), null)
    expect(data.collections[0].room).toBeDefined()
    expect(schemaCalls()[0]).toContain("The customer sees the courier's position move")
    expect(schemaCalls()[1]).toContain('no usable "live" or "room"')
  })

  it("is asked for once when it is there, and not at all in an app without it", async () => {
    runWithTools.mockReset().mockResolvedValue(live)
    await buildData(run, tracked, doc(), null)
    expect(runWithTools).toHaveBeenCalledTimes(1)
    runWithTools.mockReset().mockResolvedValue(parcels({}))
    await buildData(run, plan, doc(), null)
    expect(runWithTools).toHaveBeenCalledTimes(1)
  })

  it("keeps the first answer when the second is no better", async () => {
    runWithTools.mockReset().mockResolvedValue(parcels({ access: "private" }))
    expect((await buildData(run, tracked, doc(), null)).data.collections.map((c) => c.name)).toEqual(["parcels"])
    expect(runWithTools).toHaveBeenCalledTimes(2)
  })
})

describe("a failed foundation call", () => {
  beforeEach(() => runWithTools.mockReset())

  it("leaves a data model the next build writes again", async () => {
    runWithTools.mockRejectedValueOnce(new Error("402 Insufficient Balance"))
    const failed = await buildData(run, plan, doc(), null)
    expect(failed.data.collections).toEqual([])

    runWithTools.mockResolvedValue(answer(habits))
    const retried = await buildData(run, plan, doc({ data: failed.data }), null)
    expect(retried.data.collections.map((c) => c.name)).toEqual(["habits"])

    runWithTools.mockReset()
    await buildData(run, plan, doc({ data: retried.data }), null)
    expect(runWithTools).not.toHaveBeenCalled()
  })

  it("asks again when the data model isn't one, and never keeps an empty model from it", async () => {
    const broken = answer({ data: '{"collections":[{"name":"habits"' })
    runWithTools.mockResolvedValueOnce(broken).mockResolvedValue(answer(habits))
    expect((await buildData(run, plan, doc(), null)).data.collections.map((c) => c.name)).toEqual(["habits"])

    runWithTools.mockReset().mockResolvedValue(broken)
    const failed = await buildData(run, plan, doc(), null)
    expect(failed.data).toMatchObject({ collections: [], hash: "" })
  })

  it("leaves themes the next build makes again", async () => {
    runWithTools.mockRejectedValueOnce(new Error("402 Insufficient Balance"))
    const failed = await buildThemes(run, plan, doc(), null)
    expect(failed.themes.length).toBeGreaterThan(0)

    runWithTools.mockResolvedValue(answer({}))
    await buildThemes(run, plan, doc({ themes: failed }), null)
    expect(runWithTools).toHaveBeenCalledTimes(2)
  })
})

describe("the roles a plan gives people", () => {
  const canteen: AppPlan = { ...plan, screens: [...plan.screens, { ...plan.screens[0], id: "sign-in", name: "Sign in" }], roles: [{ id: "cook", label: "Cook", does: "Changes the menu", join: "given" }] }
  const dishes = (update: unknown) => answer({ data: { ...habits.data, collections: [{ name: "dishes", label: "Dishes", fields: [{ name: "title", type: "string" }], seed: [{ title: "Dal" }, { title: "Rice" }], access: { read: "public", create: "signedIn", update, delete: "owner" } }] } })

  it("are asked for again when no rule names them", async () => {
    runWithTools.mockReset().mockResolvedValueOnce(dishes("owner")).mockResolvedValue(dishes({ role: "cook" }))
    const { data } = await buildData(run, canteen, doc(), null)
    expect(String(runWithTools.mock.calls[1][1])).toContain('names "cook"')
    expect(data.roles).toEqual({ cook: { label: "Cook", join: "given" } })
    expect(data.collections[0].access).toMatchObject({ update: { role: ["cook"] } })
  })

  it("reach the records an app already has when a later plan brings them", async () => {
    runWithTools.mockReset().mockResolvedValue(dishes("owner"))
    const before = await buildData(run, { ...canteen, roles: undefined }, doc(), null)
    expect(before.data.roles).toBeUndefined()
    runWithTools.mockResolvedValue(dishes({ role: "cook" }))
    const { data } = await buildData(run, canteen, doc({ data: before.data }), null)
    expect(data.collections[0].access).toMatchObject({ update: { role: ["cook"] } })
    expect(data.roles?.cook.label).toBe("Cook")
  })
})
