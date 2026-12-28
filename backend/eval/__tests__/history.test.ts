import { describe, expect, it } from "vitest"

import { formatHistory, summarize, type Row } from "../history"

const row = (id: string, misses: string[], gatewayLost: string[], ready = 4, planned = 4, firstPass = 2): Row => ({
  id,
  score: { screensPlanned: planned, screensReady: ready, gatewayLost, misses, design: { kitScreens: 0, imageLedScreens: 0, hardcodedColors: 0, artDirected: false, listScreens: 0, layoutViolations: [], responsiveViolations: {} } },
  stats: { ms: 1000, attempts: 5, firstPassScreens: firstPass },
})
const meta = { at: "2026-11-30T11:30:00.000Z", commit: "abc1234", dirty: true }

describe("run history", () => {
  it("classifies each app as pass, fail or inconclusive", () => {
    const s = summarize([row("a", [], []), row("b", ["no relation"], []), row("c", [], ["x"], 3)], meta)
    expect(s.apps.map((a) => a.result)).toEqual(["pass", "fail", "inconclusive"])
  })

  it("formats one line per run, leaving inconclusive apps out of the pass rate and naming the failing ones", () => {
    const run = summarize([row("a", [], []), row("b", ["no relation"], []), row("c", [], ["x"], 3)], meta)
    expect(formatHistory([run])).toBe("2026-11-30 11:30  abc1234*  apps 1/2  built 92%  first-pass 50%  failing: b")
  })

  it("adds the flow pass rate for runs that played flows", () => {
    const withFlows = (id: string, passed: number, total: number): Row => ({ ...row(id, [], []), score: { ...row(id, [], []).score, flows: { passed, total } } })
    const run = summarize([withFlows("a", 2, 2), withFlows("b", 1, 2)], meta)
    expect(run.apps[1]).toMatchObject({ flowsPassed: 1, flowsTotal: 2 })
    expect(formatHistory([run])).toBe("2026-11-30 11:30  abc1234*  apps 2/2  built 100%  first-pass 50%  flows 75%")
  })

  it("leads with whether every feature works, and names what the run tried", () => {
    const tried = (id: string, passed: number): Row => ({ ...row(id, [], []), score: { ...row(id, [], []).score, features: { passed, total: 3 } } })
    const line = formatHistory([summarize([tried("a", 3), tried("b", 2)], { ...meta, label: "medium effort" })])
    expect(line).toContain("all features work 1/2")
    expect(line).toContain("[medium effort]")
  })

  it("says so when nothing has been recorded", () => {
    expect(formatHistory([])).toBe("No runs recorded yet.")
  })
})
