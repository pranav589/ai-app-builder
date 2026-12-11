import { describe, expect, it } from "vitest"

import { estimateBuildCredits } from "../credits"

describe("estimateBuildCredits", () => {
  it("adds a fixed part to a per-screen range", () => {
    expect(estimateBuildCredits(1)).toEqual({ low: 4, high: 10 })
    expect(estimateBuildCredits(6)).toEqual({ low: 14, high: 40 })
  })

  it("treats a plan with no screens as one", () => {
    expect(estimateBuildCredits(0)).toEqual({ low: 4, high: 10 })
  })
})
