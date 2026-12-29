import { describe, expect, it, vi } from "vitest"

const where = vi.hoisted(() => vi.fn(async () => undefined))
const set = vi.hoisted(() => vi.fn(() => ({ where })))

vi.mock("@/db", () => ({ llmUsage: { runId: "run_id" }, db: { update: () => ({ set }) } }))
vi.mock("../../usage/record", () => ({ usageFlushed: async () => [] }))

const { adoptPrebuildUsage, foundationKey, hasPrebuild, keepPrebuild, takePrebuild } = await import("../prebuild")
import type { AppPlan } from "@app/shared/agent/types"
import type { Foundation } from "../generation"

const plan = (name: string) => ({ appName: name, screens: [] }) as unknown as AppPlan
const foundation = () => ({ themes: Promise.resolve(), data: Promise.resolve(), shell: Promise.resolve() }) as unknown as Foundation

describe("prebuild", () => {
  it("keys on the plan, the design doc, the packages and the timezone", () => {
    const k = foundationKey(plan("A"), null, {}, undefined)
    expect(foundationKey(plan("A"), null, undefined, undefined)).toBe(k)
    expect(foundationKey(plan("B"), null, {}, undefined)).not.toBe(k)
    expect(foundationKey(plan("A"), "# design", {}, undefined)).not.toBe(k)
    expect(foundationKey(plan("A"), null, { "expo-camera": "~16.0.0" }, undefined)).not.toBe(k)
    // Seeds written for another timezone put every sample time hours off.
    expect(foundationKey(plan("A"), null, {}, "Asia/Kolkata")).not.toBe(k)
  })

  it("hands a prebuild over once, and only for the same inputs", () => {
    const key = foundationKey(plan("A"), null, {}, undefined)
    keepPrebuild("p1", { key, usageRunId: "prebuild-p1", foundation: foundation() })
    expect(hasPrebuild("p1", key)).toBe(true)
    expect(takePrebuild("p1", foundationKey(plan("B"), null, {}, undefined))).toBeUndefined()
    expect(takePrebuild("p1", key)?.usageRunId).toBe("prebuild-p1")
    expect(takePrebuild("p1", key)).toBeUndefined()
  })

  it("keeps only the latest plan's prebuild per project", () => {
    const a = foundationKey(plan("A"), null, {}, undefined)
    const b = foundationKey(plan("B"), null, {}, undefined)
    keepPrebuild("p2", { key: a, usageRunId: "u-a", foundation: foundation() })
    keepPrebuild("p2", { key: b, usageRunId: "u-b", foundation: foundation() })
    expect(takePrebuild("p2", a)).toBeUndefined()
    expect(takePrebuild("p2", b)?.usageRunId).toBe("u-b")
  })

  it("moves the prebuild's usage rows onto the build run", async () => {
    await adoptPrebuildUsage("prebuild-p1", "run-9")
    expect(set).toHaveBeenCalledWith({ runId: "run-9" })
    expect(where).toHaveBeenCalled()
  })
})
