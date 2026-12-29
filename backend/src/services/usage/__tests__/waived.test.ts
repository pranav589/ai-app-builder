import { describe, expect, it } from "vitest"

import { addUncached, markEdit, nothingWaived, settleScreen, waiveRun, withUsageContext } from "../context"

describe("waived work", () => {
  it("collects failures from anywhere inside the run, however deeply nested", () => {
    const waived = nothingWaived()
    withUsageContext({ runId: "r", waived }, () => {
      withUsageContext({ step: "screen", screenId: "a" }, () => settleScreen("a", false))
      withUsageContext({ step: "edit" }, () => waiveRun())
    })
    expect(waived).toMatchObject({ all: true, screens: new Set(["a"]) })
  })

  it("bills a screen that a later try in the same run got built", () => {
    const waived = nothingWaived()
    withUsageContext({ waived }, () => {
      settleScreen("a", false)
      settleScreen("a", true)
    })
    expect(waived.screens.size).toBe(0)
  })

  it("adds up what a chat run paid for uncached instructions, but not in repairs or builds, which aren't discounted", () => {
    const waived = nothingWaived()
    withUsageContext({ waived }, () => {
      addUncached(0.25)
      withUsageContext({ step: "edit" }, () => (markEdit(), addUncached(0.5)))
      withUsageContext({ repair: true }, () => addUncached(1))
      withUsageContext({ background: true }, () => addUncached(1))
    })
    expect(waived).toMatchObject({ uncachedInr: 0.75, edited: true })
  })

  it("does nothing outside a run", () => {
    expect(() => (markEdit(), addUncached(1), waiveRun(), settleScreen("a", false))).not.toThrow()
  })
})
