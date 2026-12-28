// One line per live eval run in eval/history.jsonl (committed), so pass rate and first-attempt rate can be tracked
// across prompt and pipeline changes. Pure: the runner supplies the rows and the commit.

import type { AppScore } from "./score-app"

export type Row = { id: string; score: AppScore; stats: { ms: number; attempts: number; firstPassScreens: number; costInr?: number } }

export type AppResult = "pass" | "fail" | "inconclusive"

export type RunSummary = {
  at: string
  /** Short commit the run was made on; `dirty` when the working tree had changes, which the commit alone doesn't capture. */
  commit: string
  dirty: boolean
  /** What the run was trying (--label). */
  label?: string
  apps: { id: string; result: AppResult; screensReady: number; screensPlanned: number; firstPassScreens: number; ms: number; flowsPassed?: number; flowsTotal?: number; featuresPassed?: number; featuresTotal?: number; costInr?: number }[]
}

export const resultOf = (s: AppScore): AppResult => (s.misses.length ? "fail" : s.gatewayLost.length ? "inconclusive" : "pass")

export function summarize(rows: Row[], meta: { at: string; commit: string; dirty: boolean; label?: string }): RunSummary {
  return {
    ...meta,
    apps: rows.map((r) => ({ id: r.id, result: resultOf(r.score), screensReady: r.score.screensReady, screensPlanned: r.score.screensPlanned, firstPassScreens: r.stats.firstPassScreens, ms: r.stats.ms, ...(r.score.flows ? { flowsPassed: r.score.flows.passed, flowsTotal: r.score.flows.total } : {}), ...(r.score.features ? { featuresPassed: r.score.features.passed, featuresTotal: r.score.features.total } : {}), ...(r.stats.costInr === undefined ? {} : { costInr: Number(r.stats.costInr.toFixed(2)) }) })),
  }
}

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "-")

/** One row per run, oldest first: when, on what, and the numbers worth watching (flows only on runs that played them). */
export function formatHistory(runs: RunSummary[]): string {
  const lines = runs.map((r) => {
    const decided = r.apps.filter((a) => a.result !== "inconclusive")
    const passed = decided.filter((a) => a.result === "pass").length
    const planned = r.apps.reduce((s, a) => s + a.screensPlanned, 0)
    const first = r.apps.reduce((s, a) => s + a.firstPassScreens, 0)
    const built = r.apps.reduce((s, a) => s + a.screensReady, 0)
    const bad = r.apps.filter((a) => a.result === "fail").map((a) => a.id)
    const flowsTotal = r.apps.reduce((s, a) => s + (a.flowsTotal ?? 0), 0)
    const flows = flowsTotal ? `  flows ${pct(r.apps.reduce((s, a) => s + (a.flowsPassed ?? 0), 0), flowsTotal)}` : ""
    const tried = r.apps.filter((a) => a.featuresTotal)
    const features = tried.length ? `  all features work ${tried.filter((a) => a.featuresPassed === a.featuresTotal).length}/${tried.length}` : ""
    return `${r.at.slice(0, 16).replace("T", " ")}  ${(r.commit + (r.dirty ? "*" : "")).padEnd(9)} apps ${passed}/${decided.length}  built ${pct(built, planned)}  first-pass ${pct(first, planned)}${flows}${features}${r.label ? `  [${r.label}]` : ""}${bad.length ? `  failing: ${bad.join(", ")}` : ""}`
  })
  return lines.join("\n") || "No runs recorded yet."
}
