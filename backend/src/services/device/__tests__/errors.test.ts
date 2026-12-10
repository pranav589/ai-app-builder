import { describe, expect, it } from "vitest"

import { parseReport, signatureOf } from "../errors"

describe("parseReport", () => {
  it("keeps a good report and trims it to what we store", () => {
    const r = parseReport({ message: `  ${"x".repeat(900)}  `, stack: "y".repeat(9000), source: "react", fatal: true, platform: "ios" })
    expect(r).toMatchObject({ source: "react", fatal: true, platform: "ios" })
    expect(r!.message).toHaveLength(500)
    expect(r!.stack).toHaveLength(4000)
  })

  it("turns anything unexpected into the safe default instead of storing it", () => {
    expect(parseReport({ message: "boom", source: "weird", fatal: "yes", platform: "windows", stack: 5 })).toEqual({ message: "boom", stack: null, source: "global", fatal: false, platform: null })
  })

  it("refuses a body that isn't a report", () => {
    for (const body of [null, "boom", [], {}, { message: "   " }, { message: 7 }]) expect(parseReport(body)).toBeNull()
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
