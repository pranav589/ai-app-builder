import { describe, expect, it } from "vitest"

import { validateManifest } from "../../manifest/schema"
import { generateDataTypes, normalizeDataModel } from "../data-model"
import type { DataCollection } from "../data-model-types"
import { asList, asLocation } from "../field-values"
import { normalizeQuery } from "../query"
import { reminderRuleProblems } from "../reminder-rule"

const fields = [
  { name: "startsAt", type: "datetime" },
  { name: "tags", type: "list" },
  { name: "venue", type: "location" },
  { name: "options", type: "json" },
]
const model = (seed: Record<string, unknown>[]) =>
  normalizeDataModel({ collections: [{ name: "events", label: "Events", fields, seed }], settings: {}, user: { name: "A", email: "a@b.c" } }, "h")

describe("datetime, list, json and location fields", () => {
  it("are kept by the data model and the manifest", () => {
    expect(model([]).collections[0].fields.map((f) => f.type)).toEqual(["datetime", "list", "location", "json"])
    const manifest = {
      schemaVersion: 1,
      app: { name: "App", slug: "app" },
      screens: { home: { title: "Home", presentation: "stack" } },
      navigation: { tabs: [], initial: "home" },
      collections: { events: { label: "Events", fields: Object.fromEntries(fields.map((f) => [f.name, { type: f.type }])), seed: [] } },
    }
    expect(validateManifest(manifest).diagnostics).toEqual([])
  })

  it("type a list as string[], a location as GeoPoint and json as Json, declaring those two only when used", () => {
    const ts = generateDataTypes(model([]))
    expect(ts).toContain("startsAt: string")
    expect(ts).toContain("tags: string[]")
    expect(ts).toContain("venue: GeoPoint | null")
    expect(ts).toContain("options: Json")
    expect(ts).toContain("export type GeoPoint = { lat: number; lng: number }")
    expect(ts).toContain("export type Json =")
    const plain = normalizeDataModel({ collections: [{ name: "notes", label: "Notes", fields: [{ name: "text", type: "text" }], seed: [] }], settings: {}, user: { name: "A", email: "a@b.c" } }, "h")
    expect(generateDataTypes(plain)).not.toContain("GeoPoint")
  })

  it("shapes seed values the way the AI tends to write them", () => {
    const [a, b] = model([
      { id: "e1", tags: "1, 3,5", venue: { latitude: "41.88", longitude: -87.66 } },
      { id: "e2", tags: ["jazz", null, " live "], venue: { lat: 200, lng: 0 } },
    ]).collections[0].seed
    expect([a.tags, a.venue]).toEqual([["1", "3", "5"], { lat: 41.88, lng: -87.66 }])
    expect([b.tags, b.venue]).toEqual([["jazz", "live"], null])
    expect(asList("one\ntwo")).toEqual(["one", "two"])
    expect(asLocation("Brooklyn")).toBeNull()
  })

  it("pin a sample time with no timezone to UTC, so the preview and the database read the same moment", () => {
    const [a, b, c] = model([
      { id: "e1", startsAt: "2026-12-26T19:30:00" },
      { id: "e2", startsAt: "2026-12-26T19:30:00+05:30" },
      { id: "e3", startsAt: "2026-12-26" },
    ]).collections[0].seed
    expect([a.startsAt, b.startsAt, c.startsAt]).toEqual(["2026-12-26T19:30:00Z", "2026-12-26T19:30:00+05:30", "2026-12-26"])
  })

  it("sort and filter a datetime like a date, and allow only an emptiness check on the others", () => {
    const c: DataCollection = model([]).collections[0]
    expect("query" in normalizeQuery(c, { sort: [{ field: "startsAt", dir: "asc" }], where: { startsAt: { gte: "2026-12-01T00:00:00Z" } } })).toBe(true)
    expect(normalizeQuery(c, { where: { tags: "jazz" } })).toMatchObject({ status: 400 })
    expect("query" in normalizeQuery(c, { where: { venue: { isNull: false } } })).toBe(true)
  })

  it("let a reminder fire at a datetime, or repeat on the weekdays a list holds", () => {
    const f = [
      { name: "startsAt", type: "datetime" as const },
      { name: "time", type: "string" as const },
      { name: "days", type: "list" as const },
    ]
    expect(reminderRuleProblems({ date: "startsAt" }, f)).toEqual([])
    expect(reminderRuleProblems({ time: "time", days: "days" }, f)).toEqual([])
  })
})
