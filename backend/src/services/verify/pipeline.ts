// Fast tier: cheapest gates first, stop at the first step that fails.

import type { ChangeSet, GateName, GateResult, Workspace } from "@app/shared/verify/types"
import { applyChangeSet } from "./workspace"
import { parseGate } from "./gates/parse"
import { handEditPolicyGate, policyGate } from "./gates/policy"
import { typecheckGate } from "./gates/typecheck"
import { renderGate } from "./gates/render"
import { responsiveGate } from "./gates/responsive"
import { restorePackages } from "../packages/packages.service"
import { createLimiter } from "../limiter"
import { inBackground } from "../usage/context"
import { traceSpan } from "../tracing/context"
import { traceGate } from "../tracing/gate"
import { gateConcurrency } from "./gates/concurrency"

export type Verdict = {
  ok: boolean
  ws?: Workspace
  changed: string[]
  results: GateResult[]
  /** The first gate that failed, if any. */
  failedAt?: GateName
}

export type Gate = (ws: Workspace, changed?: string[], key?: string, base?: Workspace) => GateResult | Promise<GateResult>

/**
 * Gates in one step all run, so a repair sees every problem they find: when policy stopped the run by itself, fixing it
 * only uncovered the type errors, and each round trip is one of three. The later steps need code that is right so far.
 */
const STEPS: Gate[][] = [[parseGate], [policyGate, typecheckGate], [renderGate], [responsiveGate]]

/** For what a person placed or styled themselves: it has to be safe and it has to run, but how it looks, on any phone, is up to them. */
const HAND_EDIT_STEPS: Gate[][] = [[parseGate], [handEditPolicyGate, typecheckGate], [renderGate]]

/**
 * `changed` scopes the gates to the files this attempt actually touched, so
 * a project with pre-existing files that predate these rules isn't blocked
 * by problems an edit elsewhere didn't create. Omit it to check everything
 * (a fresh build).
 *
 * `base` is the workspace before this attempt's changes, if any: several of
 * the policy gate's rules use it to only block a file for adding a violation,
 * not for one it had before the edit touched it.
 *
 * `key` identifies which project this is, so the tsc gate reuses its warm
 * LanguageService across repair rounds and repeat edits to the same project
 * instead of rebuilding it (and so an unrelated project's checks never
 * invalidate it). Omit it only for one-off checks (tests, a single eval task).
 */
export async function verifyWorkspace(ws: Workspace, changed?: string[], key?: string, base?: Workspace, extraGates: Gate[] = [], steps = STEPS): Promise<Verdict> {
  // The type check reads the packages' files from the server's cache, so they must be there before any gate runs.
  if (Object.keys(ws.packages ?? {}).length) await traceSpan("step", "restore packages", () => restorePackages(ws.packages), { packages: ws.packages })
  const results: GateResult[] = []
  for (const step of [...steps, ...extraGates.map((g) => [g])]) {
    const ran = await Promise.all(
      step.map((gate) => traceGate(gate.name.replace(/Gate$/, "") || "check", changed, () => gate(ws, changed, key, base)))
    )
    results.push(...ran)
    const failed = ran.find((r) => !r.ok)
    if (failed) return { ok: false, ws, changed: changed ?? [], results, failedAt: failed.gate }
  }
  return { ok: true, ws, changed: changed ?? [], results }
}

let verifying = 0
let finishedMs: number[] = []

/**
 * Verifies running now, and how long those finished since the last call took (the memory watch logs it each
 * minute). A check that waits for a gate slot takes longer, so a p90 well above the usual ~10 s means checks queue.
 */
export function takeVerifyLoad() {
  const ms = finishedMs.sort((a, b) => a - b)
  finishedMs = []
  return { running: verifying, finished: ms.length, p90Ms: Math.round(ms[Math.ceil(ms.length * 0.9) - 1] ?? 0), maxMs: Math.round(ms.at(-1) ?? 0) }
}

// No lock here: the heavy gates (tsc, render, responsive) each bound their own concurrency (gates/concurrency.ts), so
// one change can be type-checked while another renders. A single lock around all of them serialized every user's checks.
export function verifyChange(base: Workspace, cs: ChangeSet, key?: string, extraGates?: Gate[], steps?: Gate[][]): Promise<Verdict> {
  return traceSpan("step", "verify", (span) => {
    const asked = Date.now()
    const check = async () => {
      span.set({ queueMs: Date.now() - asked })
      const verdict = await verifyNow(base, cs, key, extraGates, steps)
      span.set({ output: { ok: verdict.ok, failedAt: verdict.failedAt, changed: verdict.changed } })
      if (!verdict.ok) span.set({ status: "error", error: `Failed at ${verdict.failedAt}` })
      return verdict
    }
    return inBackground() ? buildChecks(check) : check()
  })
}

/** Checks a change a person made by hand in the canvas. */
export const verifyHandEdit = (base: Workspace, cs: ChangeSet, key: string) => verifyChange(base, cs, key, undefined, HAND_EDIT_STEPS)

/**
 * A build's checks in flight at once, across every build. Each gate runs gateConcurrency() checks, and a check moves
 * through three of them, so twice that keeps the gates busy while capping the line an edit's check (not limited here)
 * can find at a gate to about one build check per slot.
 */
const buildChecks = createLimiter(2 * gateConcurrency())

async function verifyNow(base: Workspace, cs: ChangeSet, key?: string, extraGates?: Gate[], steps?: Gate[][]): Promise<Verdict> {
  const t0 = performance.now()
  verifying++
  try {
    const applied = await traceSpan("step", "apply change", async (span) => {
      const result = applyChangeSet(base, cs)
      if (!result.ws) span.set({ status: "error", error: "The change doesn't apply.", output: result.diagnostics })
      return result
    })
    if (!applied.ws) {
      const gate = applied.diagnostics[0]?.gate ?? "policy"
      return { ok: false, changed: applied.changed, failedAt: gate, results: [{ gate, ok: false, ms: performance.now() - t0, diagnostics: applied.diagnostics }] }
    }
    return await verifyWorkspace(applied.ws, applied.changed, key, base, extraGates, steps)
  } finally {
    verifying--
    finishedMs.push(performance.now() - t0)
  }
}

/** Blocking diagnostics as text, for the repair prompt and for logs. */
export function formatDiagnostics(v: Verdict, limit = 20): string {
  const lines: string[] = []
  for (const r of v.results) {
    for (const d of r.diagnostics) {
      if (d.severity === "warning") continue
      const at = d.file ? `${d.file}${d.line ? `:${d.line}` : ""}${d.column ? `:${d.column}` : ""}` : ""
      lines.push(`[${d.gate} ${d.code}] ${at ? at + " " : ""}${d.message}`)
      for (const rel of d.related ?? []) lines.push(`    see ${rel.file}:${rel.line}  ${rel.text}`)
    }
  }
  const shown = lines.slice(0, limit)
  if (lines.length > limit) shown.push(`…and ${lines.length - limit} more`)
  return shown.join("\n")
}
