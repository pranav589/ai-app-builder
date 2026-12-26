import { describe, expect, it } from "vitest"

import { ianaTimeZone, sampleClock } from "../time-zone"

describe("the creator's timezone", () => {
  it("accepts only a timezone name the runtime knows", () => {
    expect(ianaTimeZone("Asia/Kolkata")).toBe("Asia/Kolkata")
    expect(ianaTimeZone("Mars/Olympus")).toBeUndefined()
    expect(ianaTimeZone(5)).toBeUndefined()
  })

  it("gives the seed prompt the creator's date and offset, which can be a day ahead of UTC", () => {
    const now = new Date("2026-12-26T20:00:00Z")
    expect(sampleClock("Asia/Kolkata", now)).toContain("Today is 2026-12-27 in the creator's timezone (Asia/Kolkata, UTC+05:30)")
    expect(sampleClock("Asia/Kolkata", now)).toContain("2026-12-27T19:30:00+05:30")
    expect(sampleClock(undefined, now)).toContain("Today is 2026-12-26 in the creator's timezone (UTC, UTC+00:00)")
  })
})
