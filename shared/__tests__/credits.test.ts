import { describe, expect, it } from "vitest"

import { estimateBuildCredits } from "../credits"

describe("estimateBuildCredits", () => {
  it("scales a range with the number of screens", () => {
    expect(estimateBuildCredits(1)).toEqual({ low: 3, high: 7 })
    expect(estimateBuildCredits(6)).toEqual({ low: 18, high: 42 })
  })

  it("treats a plan with no screens as one", () => {
    expect(estimateBuildCredits(0)).toEqual({ low: 3, high: 7 })
  })
})
