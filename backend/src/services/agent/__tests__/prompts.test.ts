import { describe, expect, it } from "vitest"

import { FLOW_RULES, PLAN_FIXER_INSTRUCTIONS, PLANNER_INSTRUCTIONS } from "../prompts"

describe("flow rules", () => {
  it("reach the plan fixer as well as the planner, so a repaired plan keeps its flows", () => {
    expect(PLANNER_INSTRUCTIONS).toContain(FLOW_RULES)
    expect(PLAN_FIXER_INSTRUCTIONS).toContain(FLOW_RULES)
    expect(PLAN_FIXER_INSTRUCTIONS).toContain("Keep every screen and every flow")
  })
})
