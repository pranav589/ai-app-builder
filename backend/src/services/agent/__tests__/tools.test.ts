import { describe, expect, it } from "vitest"
import {
  approveBuildParams,
  proposePlanParams,
  requestEditParams,
  setFoundationParams,
  planInProse,
  submitFixParams,
  toolCallsToFixedPlan,
  toolCallsToFoundation,
  toolCallsToPlannerReply,
} from "@/lib/agent/tools"
import type { ToolCallLog } from "@/lib/verify/tools"
import { normalizePlan, parseEditTag, parseFoundationJson, parsePlanJson, parsePlannerReply } from "@/lib/agent/protocol"

const rawPlan = {
  appName: "Habit Tracker",
  summary: "Track daily habits",
  targetUsers: "Everyone",
  coreFeatures: ["Streaks"],
  design: { style: "Clean" },
  navigation: "Tabs",
  screens: [{ name: "Home", presentation: "tab" }],
}

describe("tool parameter schemas", () => {
  it("propose_plan and submit_fix reuse planSchema's lenient validation", () => {
    expect(proposePlanParams.parse({ plan: rawPlan }).plan.appName).toBe("Habit Tracker")
    expect(submitFixParams.parse({ plan: rawPlan }).plan.appName).toBe("Habit Tracker")
    expect(() => proposePlanParams.parse({ plan: { summary: "no appName" } })).toThrow()
  })

  it("request_edit requires an instruction", () => {
    expect(() => requestEditParams.parse({ targets: ["home"] })).toThrow()
    expect(requestEditParams.parse({ targets: ["home"], instruction: "Make it bigger." })).toEqual({ targets: ["home"], instruction: "Make it bigger." })
  })

  it("approve_build takes no arguments", () => {
    expect(approveBuildParams.parse({})).toEqual({})
  })

  it("set_foundation accepts arbitrary themes/motion/data shapes (normalizers do the sanitizing downstream)", () => {
    expect(setFoundationParams.parse({ themes: { anything: true }, data: [] })).toEqual({ themes: { anything: true }, data: [] })
  })
})

describe("toolCallsToPlannerReply", () => {
  it("maps a propose_plan call to the same shape parsePlannerReply's <plan> tag produces", () => {
    const log: ToolCallLog = [{ name: "propose_plan", args: { plan: rawPlan } }]
    const fromTool = toolCallsToPlannerReply(log)
    const fromTag = parsePlannerReply(`<plan>${JSON.stringify(rawPlan)}</plan>`)
    expect(fromTool.plan).toEqual(fromTag.plan)
    expect(fromTool.edit).toBeNull()
  })

  it("gives every screen a unique stable id, same as normalizePlan", () => {
    const dup = { ...rawPlan, screens: [{ name: "Home" }, { name: "Home" }] }
    const fromTool = toolCallsToPlannerReply([{ name: "propose_plan", args: { plan: dup } }])
    expect(fromTool.plan?.screens.map((s) => s.id)).toEqual(normalizePlan(dup)!.screens.map((s) => s.id))
  })

  it("maps a request_edit call to the same shape parseEditTag's <edit> tag produces", () => {
    const log: ToolCallLog = [{ name: "request_edit", args: { targets: ["home", "about"], instruction: "Make the header bigger." } }]
    const fromTool = toolCallsToPlannerReply(log)
    const fromTag = parseEditTag(`<edit targets="home,about">Make the header bigger.</edit>`)
    expect(fromTool.edit).toEqual(fromTag)
    expect(fromTool.plan).toBeNull()
  })

  it("reports approved only when approve_build was called", () => {
    expect(toolCallsToPlannerReply([{ name: "approve_build", args: {} }]).approved).toBe(true)
    expect(toolCallsToPlannerReply([]).approved).toBe(false)
  })
})

describe("planInProse", () => {
  it("pulls a plan written as JSON in the prose out, leaving the prose", () => {
    const r = planInProse(`Adding a Settings screen now.
${JSON.stringify(rawPlan)}`)
    expect(r?.plan).toEqual(normalizePlan(rawPlan))
    expect(r?.prose).toBe("Adding a Settings screen now.")
  })

  it("accepts a { plan } wrapper and hands an invalid plan back raw for the fixer", () => {
    expect(planInProse(JSON.stringify({ plan: rawPlan }))?.plan).toEqual(normalizePlan(rawPlan))
    const bad = planInProse(`{"screens": [], "appName": 3}`)
    expect(bad?.plan).toBeNull()
    expect(bad?.raw).toEqual({ screens: [], appName: 3 })
  })

  it("ignores prose without a plan-shaped object", () => {
    expect(planInProse("Sure, I'll make the header bigger.")).toBeNull()
    expect(planInProse(`Use {"id": 1} here.`)).toBeNull()
  })
})

describe("toolCallsToFixedPlan", () => {
  it("maps a submit_fix call to the same plan parsePlanJson produces", () => {
    const fromTool = toolCallsToFixedPlan([{ name: "submit_fix", args: { plan: rawPlan } }])
    const fromJson = parsePlanJson(JSON.stringify(rawPlan))
    expect(fromTool).toEqual(fromJson)
  })

  it("returns null without a submit_fix call", () => {
    expect(toolCallsToFixedPlan([])).toBeNull()
  })
})

describe("toolCallsToFoundation", () => {
  it("maps a set_foundation call to the same shape parseFoundationJson produces", () => {
    const args = { themes: { x: 1 }, motion: "expressive", data: { collections: [] } }
    const fromTool = toolCallsToFoundation([{ name: "set_foundation", args }])
    const fromJson = parseFoundationJson(JSON.stringify(args))
    expect(fromTool).toEqual(fromJson)
  })

  it("parses themes and data the model sent as JSON strings", () => {
    const data = { collections: [{ name: "posts" }] }
    const out = toolCallsToFoundation([{ name: "set_foundation", args: { themes: JSON.stringify([{ id: "a" }]), data: JSON.stringify(data) } }])
    expect(out).toMatchObject({ themes: [{ id: "a" }], data })
  })

  it("keeps the JSON before a stray closing brace", () => {
    const data = { collections: [{ name: "posts" }], user: { name: "A" } }
    const out = toolCallsToFoundation([{ name: "set_foundation", args: { data: `${JSON.stringify(data)}}` } }])
    expect(out).toMatchObject({ data })
  })

  it("leaves a string that is not JSON as it is", () => {
    expect(toolCallsToFoundation([{ name: "set_foundation", args: { data: "not json" } }])).toMatchObject({ data: "not json" })
  })

  it("returns null without a set_foundation call", () => {
    expect(toolCallsToFoundation([])).toBeNull()
  })
})

describe("packages in plans and edits", () => {
  it("carries a plan's packages through", () => {
    const plan = toolCallsToPlannerReply([{ name: "propose_plan", args: { plan: { ...rawPlan, packages: ["date-fns", "dayjs@1"] } } }]).plan
    expect(plan?.packages).toEqual(["date-fns", "dayjs@1"])
  })

  it("drops a plan's packages when there are more than one plan may add", () => {
    const plan = toolCallsToPlannerReply([{ name: "propose_plan", args: { plan: { ...rawPlan, packages: ["a", "b", "c", "d", "e", "f"] } } }]).plan
    expect(plan?.packages).toBeUndefined()
  })

  it("carries an edit's packages through", () => {
    const { edit } = toolCallsToPlannerReply([{ name: "request_edit", args: { targets: ["home"], instruction: "Format dates.", packages: ["date-fns"] } }])
    expect(edit?.packages).toEqual(["date-fns"])
  })
})
