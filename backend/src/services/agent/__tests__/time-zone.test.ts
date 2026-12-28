import { describe, expect, it } from "vitest"

import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { ianaTimeZone, sampleClock, seedsToUtc } from "../time-zone"

const classes = (seed: Record<string, unknown>[]) =>
  normalizeDataModel(
    {
      collections: [
        { name: "classes", label: "Classes", fields: [{ name: "title", type: "string" }, { name: "startsAt", type: "datetime" }, { name: "day", type: "date" }], seed },
        { name: "teachers", label: "Teachers", fields: [{ name: "joinedAt", type: "datetime" }], seed: [{ id: "t1", joinedAt: "2026-12-01T09:00:00" }] },
      ],
    },
    "h"
  )
const starts = (d: ReturnType<typeof classes>) => d.collections[0].seed.map((r) => r.startsAt)

describe("the creator's timezone", () => {
  it("accepts only a timezone name the runtime knows", () => {
    expect(ianaTimeZone("Asia/Kolkata")).toBe("Asia/Kolkata")
    expect(ianaTimeZone("Mars/Olympus")).toBeUndefined()
    expect(ianaTimeZone(5)).toBeUndefined()
  })

  it("asks for the creator's own date and clock time, which can be a day ahead of UTC", () => {
    const now = new Date("2026-12-26T20:00:00Z")
    expect(sampleClock("Asia/Kolkata", now)).toContain("Today is 2026-12-27 in the creator's timezone (Asia/Kolkata)")
    expect(sampleClock("Asia/Kolkata", now)).toContain("2026-12-27T19:30:00 for 7:30 pm today")
    expect(sampleClock(undefined, now)).toContain("Today is 2026-12-26 in the creator's timezone (UTC)")
  })
})

describe("seedsToUtc", () => {
  it("stores the creator's clock time as the UTC moment it is, however the AI wrote it", () => {
    const data = classes([
      { id: "a", startsAt: "2026-12-28T07:00:00", day: "2026-12-28" },
      { id: "b", startsAt: "2026-12-28T18:00:00Z" },
      { id: "c", startsAt: "2026-12-28T07:00:00+00:00" },
      { id: "d", startsAt: "2026-12-28T07:00:00+05:30" },
      { id: "e", startsAt: "2026-12-28T02:00:00" },
    ])
    const utc = seedsToUtc(data, "Asia/Kolkata")
    expect(starts(utc)).toEqual([
      "2026-12-28T01:30:00.000Z",
      "2026-12-28T12:30:00.000Z",
      "2026-12-28T01:30:00.000Z",
      "2026-12-28T01:30:00.000Z",
      // 2am in Pune is still the evening before in UTC.
      "2026-12-27T20:30:00.000Z",
    ])
    // A bare day is a day, not a moment.
    expect(utc.collections[0].seed[0].day).toBe("2026-12-28")
  })

  it("keeps the clock time across a daylight-saving change", () => {
    const utc = seedsToUtc(classes([{ id: "w", startsAt: "2026-01-15T09:00:00" }, { id: "s", startsAt: "2026-07-15T09:00:00" }]), "America/New_York")
    expect(starts(utc)).toEqual(["2026-01-15T14:00:00.000Z", "2026-07-15T13:00:00.000Z"])
  })

  it("converts only the collections named, so a time already stored in UTC is never shifted again", () => {
    const utc = seedsToUtc(classes([{ id: "a", startsAt: "2026-12-28T07:00:00" }]), "Asia/Kolkata", ["classes"])
    expect(starts(utc)).toEqual(["2026-12-28T01:30:00.000Z"])
    expect(utc.collections[1].seed[0].joinedAt).toBe("2026-12-01T09:00:00Z")
  })

  it("leaves a creator on UTC, or one whose timezone isn't known, at the clock time written", () => {
    expect(starts(seedsToUtc(classes([{ id: "a", startsAt: "2026-12-28T07:00:00" }])))).toEqual(["2026-12-28T07:00:00.000Z"])
  })
})
