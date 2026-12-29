import { describe, expect, it } from "vitest"

import type { AgentEvent, AppPlan } from "@app/shared/agent/types"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import type { DataCollection } from "@app/shared/app-runtime/data-model"
import { buildAttempts, scoreApp, withFeatures, withFlows } from "../score-app"

const plan = { screens: [{ id: "a" }, { id: "b" }], design: {} } as AppPlan
const col = (name: string, extra: Partial<DataCollection> = {}): DataCollection => ({ name, label: name, fields: [], seed: [], ...extra })
const doc = (collections: DataCollection[], ready = 2): AppDoc => ({
  v: 2,
  backend: { provider: "local" },
  screens: [{ id: "a", name: "A", state: ready > 0 ? "ready" : "pending" }, { id: "b", name: "B", state: ready > 1 ? "ready" : "pending" }],
  data: { collections, settings: {}, user: { name: "x", email: "x" }, hash: "" },
})
const expects = { minCollections: 2, minScreens: 2, relations: true, sharedData: true }

describe("scoreApp", () => {
  it("passes an app that meets every expectation", () => {
    const posts = col("posts", { access: "shared" })
    const comments = col("comments", { fields: [{ name: "post", type: "relation", to: "posts" }] })
    expect(scoreApp(plan, doc([posts, comments]), expects).misses).toEqual([])
  })

  it("reports each miss: unbuilt screens, no relation, open-only data", () => {
    const { misses } = scoreApp(plan, doc([col("posts"), col("comments")], 1), expects)
    expect(misses).toEqual(["1 of 2 planned screens did not build", "no relation field between collections", "no collection shared between users (publicly readable, owner-editable)"])
  })

  it("fails everything it can when there is no plan", () => {
    expect(scoreApp(null, doc([]), { minCollections: 1, minScreens: 1 }).misses).toContain("no plan was produced")
  })
})

describe("scoreApp design", () => {
  it("counts kit and image-led screens and stray colors on ready screens only, and reads the plan's art direction", () => {
    const d = doc([], 2)
    d.screens[0].code = `import { Screen, Hero } from "@/kit"\nexport default () => <Screen><Hero title="x" /></Screen>`
    d.screens[1].code = `export default () => <View style={{ a: "#ff0000", b: "#00ff00", c: "#0000ff", d: "#fff" }} />`
    const directed = { screens: plan.screens, design: { signature: "tall cards", fontPairing: "inter" } } as unknown as AppPlan
    expect(scoreApp(directed, d, { minCollections: 0, minScreens: 0 }).design).toMatchObject({ kitScreens: 1, imageLedScreens: 1, hardcodedColors: 3, artDirected: true, listScreens: 0 })
    expect(scoreApp(plan, doc([], 0), { minCollections: 0, minScreens: 0 }).design).toEqual({ kitScreens: 0, imageLedScreens: 0, hardcodedColors: 0, artDirected: false, listScreens: 0, layoutViolations: [], responsiveViolations: {} })
  })
})

describe("scoreApp layout", () => {
  it("counts ListScreen screens, and turns a layout violation into a miss", () => {
    const d = doc([], 2)
    const [a, b] = d.screens
    a.code = `import { ListScreen, Text } from "@/kit"
export default () => <ListScreen data={[]} keyExtractor={(r) => r.id} renderItem={() => <Text>x</Text>} />`
    b.code = `export default () => <View style={{ flex: 1 }} />`
    const score = scoreApp(plan, d, { minCollections: 0, minScreens: 0 })
    expect(score.design.listScreens).toBe(1)
    expect(score.design.layoutViolations).toEqual([`${b.id}: layout_root`])
    expect(score.misses).toContain(`layout: ${b.id}: layout_root`)
  })
})

describe("scoreApp gateway errors", () => {
  it("does not count a screen lost to a gateway error as the app's miss, but reports it", () => {
    const d = doc([col("a"), col("b")], 1)
    d.screens[1] = { id: "b", name: "B", state: "error", error: "500 Internal Server Error" }
    const s = scoreApp(plan, d, { minCollections: 2, minScreens: 2 })
    expect(s.misses).toEqual([])
    expect(s.gatewayLost).toEqual(["b"])
  })

  it("still counts a screen that failed for another reason", () => {
    const d = doc([col("a"), col("b")], 1)
    d.screens[1] = { id: "b", name: "B", state: "error", error: "Didn't pass the verified engine's checks" }
    expect(scoreApp(plan, d, { minCollections: 2, minScreens: 2 }).misses).toEqual(["1 of 2 planned screens did not build"])
  })
})

describe("scoreApp responsive violations", () => {
  it("counts each responsive layout rule per app, apart from the other layout rules", () => {
    const d = doc([], 2)
    d.screens[0].code = `import { Screen } from "@/kit"
export default () => <Screen><View style={{ width: 400 }} /><View style={{ width: 500 }} /></Screen>`
    d.screens[1].code = `export default () => <View style={{ flex: 1 }} />`
    const { design } = scoreApp(plan, d, { minCollections: 0, minScreens: 0 })
    expect(design.responsiveViolations).toEqual({ layout_fixed_width: 2 })
    expect(design.layoutViolations).toContain(`${d.screens[1].id}: layout_root`)
  })
})

describe("withFlows", () => {
  const score = () => scoreApp(plan, doc([col("a"), col("b")]), { ...expects, relations: false, sharedData: false })

  it("counts passing flows and makes each failing one a miss", () => {
    const s = withFlows(score(), [{ flow: "Add", ok: true }, { flow: "Delete", ok: false, problem: "Step 2: no Delete" }])
    expect(s.flows).toEqual({ passed: 1, total: 2 })
    expect(s.misses.at(-1)).toBe('flow "Delete" fails: Step 2: no Delete')
  })

  it("leaves the score alone when no flows were played", () => {
    expect(withFlows(score(), null)).toEqual(score())
    expect(withFlows(score(), []).flows).toBeUndefined()
  })
})

describe("buildAttempts", () => {
  it("leaves out the attempts that repair user flows once the app is ready", () => {
    const attempt = (n: number, ok: boolean): AgentEvent => ({ type: "attempt", n, ok, modelMs: 0, gatesMs: 0 })
    const events: AgentEvent[] = [attempt(1, false), attempt(2, true), { type: "phase", phase: "ready" }, attempt(1, true)]
    expect(buildAttempts(events)).toHaveLength(2)
    expect(buildAttempts(events.slice(0, 2))).toHaveLength(2)
  })
})

describe("withFeatures", () => {
  it("makes a feature that doesn't work a miss, and leaves an untried app alone", () => {
    const score = scoreApp(plan, doc([col("posts")]), { minCollections: 1, minScreens: 1 })
    const result = (ok: boolean) => ({ feature: "add", ok, reason: "nothing happened", steps: [], costInr: 0 })
    expect(withFeatures(score, null)).toBe(score)
    expect(withFeatures(score, [result(true), result(false)])).toMatchObject({ features: { passed: 1, total: 2 }, misses: ['feature "add" doesn\'t work: nothing happened'] })
  })
})
