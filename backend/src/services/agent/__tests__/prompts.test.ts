import { describe, expect, it } from "vitest"

import { CONNECT_BACKEND_STEPS } from "../ai-needs-backend"
import { FLOW_RULES, PLAN_FIXER_INSTRUCTIONS, PLANNER_INSTRUCTIONS } from "../prompts"

describe("AI without a backend", () => {
  it("has the planner tell the person how to connect one", () => {
    expect(PLANNER_INSTRUCTIONS.split(CONNECT_BACKEND_STEPS)).toHaveLength(3)
  })
})

describe("flow rules", () => {
  it("reach the plan fixer as well as the planner, so a repaired plan keeps its flows", () => {
    expect(PLANNER_INSTRUCTIONS).toContain(FLOW_RULES)
    expect(PLAN_FIXER_INSTRUCTIONS).toContain(FLOW_RULES)
    expect(PLAN_FIXER_INSTRUCTIONS).toContain("Keep every screen and every flow")
  })
})
