import { describe, expect, it } from "vitest"

import { nothingWaived, settleScreen, waiveRun, withUsageContext } from "../context"

describe("waived work", () => {
  it("collects failures from anywhere inside the run, however deeply nested", () => {
    const waived = nothingWaived()
    withUsageContext({ runId: "r", waived }, () => {
      withUsageContext({ step: "screen", screenId: "a" }, () => settleScreen("a", false))
      withUsageContext({ step: "edit" }, () => waiveRun())
    })
    expect(waived).toEqual({ all: true, screens: new Set(["a"]) })
  })

  it("bills a screen that a later try in the same run got built", () => {
    const waived = nothingWaived()
    withUsageContext({ waived }, () => {
      settleScreen("a", false)
      settleScreen("a", true)
    })
    expect(waived.screens.size).toBe(0)
  })

  it("does nothing outside a run", () => {
    expect(() => (waiveRun(), settleScreen("a", false))).not.toThrow()
  })
})
