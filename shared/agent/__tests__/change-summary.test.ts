import { describe, expect, it } from "vitest"
import { parseChangeSummary, summarizeChange } from "../change-summary"

const screens = [
  { name: "Notes", path: "app/(tabs)/notes.tsx" },
  { name: "Settings", path: "app/(tabs)/settings.tsx" },
  { name: "Detail", path: "app/detail.tsx" },
]

describe("summarizeChange", () => {
  it("names changed screens and lists the untouched ones", () => {
    const s = summarizeChange({ changed: ["app/(tabs)/notes.tsx"], screens, targeted: ["app/(tabs)/notes.tsx"], version: 5 })
    expect(s).toEqual({ changed: ["Notes"], untouched: ["Settings", "Detail"], outOfScope: [], undoTo: 4 })
  })
  it("flags another screen that changed, but not a shared file", () => {
    const s = summarizeChange({ changed: ["app/(tabs)/notes.tsx", "app/detail.tsx", "components/Card.tsx"], screens, targeted: ["app/(tabs)/notes.tsx"], version: 3 })
    expect(s.changed).toEqual(["Notes", "Detail", "components/Card.tsx"])
    expect(s.outOfScope).toEqual(["Detail"])
  })
  it("flags nothing when the request named no target, and has nothing to undo to on version 1", () => {
    const s = summarizeChange({ changed: ["app/detail.tsx"], screens, targeted: [], version: 1 })
    expect(s.outOfScope).toEqual([])
    expect(s.undoTo).toBeNull()
  })
})

describe("parseChangeSummary", () => {
  it("round-trips a summary and rejects anything else", () => {
    const s = summarizeChange({ changed: ["app/detail.tsx"], screens, targeted: [], version: 2 })
    expect(parseChangeSummary(JSON.parse(JSON.stringify(s)))).toEqual(s)
    expect(parseChangeSummary({ changed: "x" })).toBeUndefined()
    expect(parseChangeSummary(null)).toBeUndefined()
  })
})
