import { describe, expect, it } from "vitest"
import { gateReasons, type PackageFacts } from "../native-gate"

const now = new Date("2026-12-23T00:00:00Z")
const good: PackageFacts = { weeklyDownloads: 50_000, publishedAt: "2026-01-01T00:00:00Z", deprecated: false, license: "MIT", hasConfigPlugin: false }

describe("gateReasons", () => {
  it("passes an established, popular, openly licensed package", () => {
    expect(gateReasons(good, now)).toEqual([])
  })
  it.each([
    [{ weeklyDownloads: 9_999 }, "weekly downloads"],
    [{ publishedAt: "2026-12-01T00:00:00Z" }, "days old"],
    [{ deprecated: true }, "deprecated"],
    [{ license: "GPL-3.0" }, "license GPL-3.0"],
    [{ license: null }, "license missing"],
    [{ hasConfigPlugin: true }, "config plugin"],
  ])("sends %j to a person", (change, text) => {
    const reasons = gateReasons({ ...good, ...change }, now)
    expect(reasons).toHaveLength(1)
    expect(reasons[0]).toContain(text)
  })
  it("lists every reason", () => {
    expect(gateReasons({ ...good, deprecated: true, weeklyDownloads: 1 }, now)).toHaveLength(2)
  })
})
