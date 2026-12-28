import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AppPlan } from "@app/shared/agent/types"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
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
