import { describe, expect, it } from "vitest"

import { parseDevice, parseReport, signatureOf } from "../errors"

describe("parseReport", () => {
  it("keeps a good report and trims it to what we store", () => {
    const r = parseReport({ message: `  ${"x".repeat(900)}  `, stack: "y".repeat(9000), source: "react", fatal: true, platform: "ios" })
    expect(r).toMatchObject({ source: "react", fatal: true, platform: "ios" })
    expect(r!.message).toHaveLength(500)
    expect(r!.stack).toHaveLength(4000)
  })

  it("turns anything unexpected into the safe default instead of storing it", () => {
    expect(parseReport({ message: "boom", source: "weird", fatal: "yes", platform: "windows", stack: 5 })).toEqual({ message: "boom", stack: null, source: "global", fatal: false, platform: null, device: null })
  })

  it("keeps the phone's description and a promise source", () => {
    const r = parseReport({ message: "boom", source: "promise", device: { width: 360.4, height: 800, fontScale: 1.3, osVersion: "14", model: "Pixel 7" } })
    expect(r).toMatchObject({ source: "promise", device: { width: 360, height: 800, fontScale: 1.3, osVersion: "14", model: "Pixel 7" } })
  })

  it("refuses a body that isn't a report", () => {
    for (const body of [null, "boom", [], {}, { message: "   " }, { message: 7 }]) expect(parseReport(body)).toBeNull()
  })
})

describe("parseDevice", () => {
  it("drops a description that is missing a size or has an impossible one, without refusing the report", () => {
    for (const bad of [null, "phone", {}, { width: 0, height: 800, fontScale: 1 }, { width: 360, height: 800 }, { width: 360, height: 800, fontScale: 99 }, { width: "360", height: 800, fontScale: 1 }]) expect(parseDevice(bad)).toBeNull()
    expect(parseReport({ message: "boom", device: { width: 0 } })).toMatchObject({ message: "boom", device: null })
  })

  it("trims the free text it keeps", () => {
    expect(parseDevice({ width: 360, height: 800, fontScale: 1, osVersion: "x".repeat(200), model: "   " })).toEqual({ width: 360, height: 800, fontScale: 1, osVersion: "x".repeat(60), model: null })
  })
})

describe("signatureOf", () => {
  const stack = (line: number) => `Error: x is undefined\n    at Home (http://phone/app.bundle:${line}:12)\n    at renderWithHooks (react.js:1:1)`

  it("calls the same error the same after an edit moved its line and column", () => {
    expect(signatureOf("x is undefined", stack(10))).toBe(signatureOf("x is undefined", stack(400)))
  })

  it("tells apart errors with another message or another function", () => {
    const base = signatureOf("x is undefined", stack(10))
    expect(signatureOf("y is undefined", stack(10))).not.toBe(base)
    expect(signatureOf("x is undefined", stack(10).replace("Home", "Profile"))).not.toBe(base)
  })

  it("still works with no stack", () => {
    expect(signatureOf("boom", null)).toHaveLength(16)
  })
})
