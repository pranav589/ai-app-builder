import { describe, expect, it } from "vitest"
import { newlyHolds, savedData } from "@/lib/verify/saved-data"

const row = (name: string) => ({ id: name, createdAt: "", name })
const connected = (...names: string[]) => savedData({ collections: { habits: names.map(row) }, settings: {} })
// How a local app's store lands: JSON text under one key.
const local = (state: unknown) => savedData({ collections: {}, settings: { "asyncStorage:app:habits": JSON.stringify({ state, version: 0 }) } })

describe("savedData", () => {
  it("changes with an added, changed or removed record, in a connected app and in a local one", () => {
    expect(connected("Read").key).toBe(connected("Read").key)
    expect(connected("Read").key).not.toBe(connected("Read", "Run").key)
    expect(local({ items: [{ done: false }] }).key).not.toBe(local({ items: [{ done: true }] }).key)
    expect(local({ items: [row("Read")] }).key).not.toBe(local({ items: [] }).key)
  })

  it("finds an entered text or number only when it is new", () => {
    expect(newlyHolds(connected("Read"), connected("Read", "Morning run"), "morning run ")).toBe(true)
    expect(newlyHolds(connected("Read"), connected("Read", "Run"), "Read")).toBe(false)
    expect(newlyHolds(connected("Read"), connected("Read", "Read"), "Read")).toBe(true)
    expect(newlyHolds(local({ dailyGoal: 8 }), local({ dailyGoal: 10 }), "10")).toBe(true)
    expect(newlyHolds(local({ dailyGoal: 8 }), local({ dailyGoal: 100 }), "10")).toBe(false)
  })
})
