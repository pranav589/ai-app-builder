// The run state machine: write -> verify -> (repair -> verify)x<=maxRepairs ->
// committed | needs_user. The repair budget belongs to the run, so a run can
// never loop. Model-agnostic (ModelAdapter) so it can be unit tested with a
// fake model and exercised for real from lib/verify/coder.ts.

import type { ChangeSet, FileChange, GateName, RunState, Workspace } from "@app/shared/verify/types"
import { formatDiagnostics, verifyChange, type Gate, type Verdict } from "./pipeline"
import { applyChangeSet } from "./workspace"
import { repairPrompt } from "./prompts"
import { parseReply } from "./protocol"
import { describeToolCalls, toolCallsToChangeSet, type ToolCallLog } from "./tools"
import { logTiming } from "../timing"
import { currentUsageContext, withUsageContext } from "../usage/context"
import { traceSpan } from "../tracing/context"

export const MAX_REPAIRS = 3
/** Attempts the usual model gets before a stronger one takes over: most drafts pass by their second, and one that hasn't tends to fail the same way again. */
const USUAL_ATTEMPTS = 2

/** A user turn in parts is sent as separate blocks: the first one is cached on its own (agent/messages-api.ts), so a long head every call of a build shares is read from the cache. */
export type Turn = { role: "user"; content: string | string[] } | { role: "assistant"; content: string }

export type ModelReply = {
  /** The tagged-text reply, when the model didn't call a tool (or tool-calling is off). */
  text: string
  /** Set when the model called write_file/edit_file/delete_file/patch_manifest/ask_question instead of replying in tagged text. */
  toolCalls?: ToolCallLog
  modelMs: number
  tokens?: { prompt?: number; completion?: number }
}

/** `onDelta`, when given, is called with each streamed chunk of the model's reply as it arrives. `strong` asks for the stronger model, if one is set up. */
export type ModelAdapter = (turns: Turn[], onDelta?: (delta: string) => void, opts?: { strong?: boolean }) => Promise<ModelReply>

export type Attempt = {
  n: number
  modelMs: number
  gatesMs: number
  ok: boolean
  failedAt?: GateName
  diagnostics?: string
  files: string[]
  tokens?: { prompt?: number; completion?: number }
}

export type RunResult =
  | { state: "committed"; ws: Workspace; changed: string[]; intent: string; declined: boolean; attempts: Attempt[]; /** All of it as one change to the workspace the run started from. */ changeSet: ChangeSet }
  | { state: "needs_user"; reason: "question" | "exhausted"; message: string; attempts: Attempt[] }

export type RunOpts = {
  maxRepairs?: number
  /** Start with the stronger model: the usual one already had its go at this elsewhere (a second round of flow repair). */
  strong?: boolean
  onState?: (s: RunState, info?: string) => void
  /** VERIFY_DEBUG_FAIL: makes `gate` fail the first `n` attempts with a synthetic diagnostic. */
  debugFail?: { gate: GateName; n: number }
  /** Identifies this project to the tsc gate's warm-LanguageService cache (lib/verify/gates/typecheck.ts). */
  projectKey?: string
  /** Streamed chunks of the model's reply for the attempt in progress, if the adapter supports it. */
  onDelta?: (delta: string) => void
  /** Extra gates beyond the normal pipeline (parse/policy/tsc/render) -- the backend-conversion step adds uiFreezeGate, verified-edit and screen generation never do. */
  extraGates?: Gate[]
  /** Files the change must leave written (a new screen's own file): a change without one goes back for a repair. */
  requiredFiles?: string[]
}

/**
 * A repair is applied on top of the previous attempt rather than replacing it,
 * so it can be a small edit_file patch instead of a whole-file rewrite (a
 * rewrite is most of a repair's model time): every file that attempt changed
 * is carried over as a write of its resulting content (after autoImport etc.),
 * then the repair's own operations run against those. A patch_manifest in the
 * repair replaces the previous one; without one, the previous one stands.
 */
export function onDraft(draft: { cs: ChangeSet; ws: Workspace }, next: ChangeSet): ChangeSet {
  const carried: FileChange[] = [...new Set(draft.cs.files.map((f) => f.path))].map((path) => {
    const content = draft.ws.files[path]
    return content === undefined ? { path, op: "delete" as const } : { path, op: "write" as const, content }
  })
  return {
    intent: next.intent || draft.cs.intent,
    declined: next.declined,
    manifestPatch: next.manifestPatch.length ? next.manifestPatch : draft.cs.manifestPatch,
    files: [...carried, ...next.files],
  }
}

export async function runChange(base: Workspace, userPrompt: string | string[], model: ModelAdapter, opts: RunOpts = {}): Promise<RunResult> {
  const maxRepairs = opts.maxRepairs ?? MAX_REPAIRS
  const emit = opts.onState ?? (() => {})
  const turns: Turn[] = [{ role: "user", content: userPrompt }]
  const attempts: Attempt[] = []
  // The last attempt that applied cleanly (it may still have failed a gate): repairs build on it.
  let draft: { cs: ChangeSet; ws: Workspace } | null = null
  emit("received")

  for (let n = 1; n <= maxRepairs + 1; n++) {
    const outcome = await traceSpan("step", n === 1 ? "attempt 1" : `repair round ${n - 1}`, async (span): Promise<RunResult | null> => {
      emit(n === 1 ? "writing" : "repairing", n === 1 ? undefined : `round ${n - 1} of ${maxRepairs}`)
      // Every call after the first only fixes our own failed draft, so it is recorded but not billed to the user.
      const call = () => model(turns, opts.onDelta, { strong: opts.strong || n > USUAL_ATTEMPTS })
      const out = await (n === 1 ? call() : withUsageContext({ repair: true }, call))
      turns.push({ role: "assistant", content: out.toolCalls?.length ? describeToolCalls(out.toolCalls) : out.text })
      const parsed = out.toolCalls?.length ? { ...toolCallsToChangeSet(out.toolCalls, ""), problems: [] as string[] } : parseReply(out.text)

      if (parsed.question && !parsed.changeSet.files.length) {
        attempts.push({ n, modelMs: out.modelMs, gatesMs: 0, ok: false, files: [], tokens: out.tokens })
        emit("needs_user", parsed.question)
        return { state: "needs_user", reason: "question", message: parsed.question, attempts }
      }

      emit("verifying")
      const g0 = performance.now()
      let verdict: Verdict
      if (parsed.problems.length) {
        verdict = {
          ok: false,
          changed: [],
          failedAt: "parse",
          results: [{ gate: "parse", ok: false, ms: 0, diagnostics: parsed.problems.map((message) => ({ gate: "parse" as const, code: "protocol", severity: "error" as const, message })) }],
        }
      } else if (opts.debugFail && n <= opts.debugFail.n) {
        verdict = {
          ok: false,
          changed: [],
          failedAt: opts.debugFail.gate,
          results: [
            {
              gate: opts.debugFail.gate,
              ok: false,
              ms: 0,
              diagnostics: [{ gate: opts.debugFail.gate, code: "debug_fail", severity: "error", message: `Synthetic failure from VERIFY_DEBUG_FAIL (attempt ${n}).` }],
            },
          ],
        }
      } else {
        const cs: ChangeSet = draft ? onDraft(draft, parsed.changeSet) : parsed.changeSet
        // A change that passes every gate without the file it was asked for would commit as nothing.
        const missing = (opts.requiredFiles ?? []).filter((path) => !cs.files.some((f) => f.path === path && f.op === "write") && base.files[path] === undefined)
        if (missing.length) {
          // The repair is told its change is kept as a draft, so what it did write carries over.
          const applied = applyChangeSet(base, cs).ws
          if (applied) draft = { cs, ws: applied }
          verdict = {
            ok: false,
            changed: [],
            failedAt: "parse",
            results: [{ gate: "parse", ok: false, ms: 0, diagnostics: missing.map((path) => ({ gate: "parse" as const, code: "missing_file", severity: "error" as const, file: path, message: `The change doesn't write ${path}. Call write_file for it with the complete file, alongside the files you already wrote.` })) }],
          }
        } else {
          verdict = await verifyChange(base, cs, opts.projectKey, opts.extraGates)
          if (verdict.ws) draft = { cs, ws: verdict.ws }
        }
      }
      const diagnostics = verdict.ok ? undefined : formatDiagnostics(verdict)
      const gatesMs = performance.now() - g0
      logTiming(
        opts.projectKey ?? "verify",
        `attempt ${n}`,
        out.modelMs + gatesMs,
        `model=${out.modelMs}ms gates=${Math.round(gatesMs)}ms [${verdict.results.map((r) => `${r.gate}=${Math.round(r.ms)}ms${r.ok ? "" : "!"}`).join(" ")}] ${verdict.ok ? "ok" : `failed_at=${verdict.failedAt}`}`
      )
      // The only record of why a build failed: the person just sees that it did.
      if (diagnostics) {
        const { screenId } = currentUsageContext()
        console.warn(`[verify ${opts.projectKey ?? "-"}]${screenId ? ` screen ${screenId}` : ""} attempt ${n} failed at ${verdict.failedAt}:\n${diagnostics}`)
      }
      attempts.push({
        n,
        modelMs: out.modelMs,
        gatesMs,
        ok: verdict.ok,
        failedAt: verdict.failedAt,
        diagnostics,
        files: parsed.changeSet.files.map((f) => `${f.op} ${f.path}`),
        tokens: out.tokens,
      })

      span.set({ output: { ok: verdict.ok, failedAt: verdict.failedAt, files: parsed.changeSet.files.map((f) => `${f.op} ${f.path}`), diagnostics } })
      if (verdict.ok) {
        emit("committed")
        return { state: "committed", ws: verdict.ws!, changed: verdict.changed, intent: draft?.cs.intent || parsed.changeSet.intent, declined: !!(draft?.cs.declined ?? parsed.changeSet.declined), attempts, changeSet: draft?.cs ?? parsed.changeSet }
      }
      span.set({ status: "error", error: `Failed at ${verdict.failedAt}` })
      emit("verifying", `failed at ${verdict.failedAt}: ${diagnostics}`)
      if (n <= maxRepairs) turns.push({ role: "user", content: repairPrompt(diagnostics!, n, maxRepairs + 1) })
      return null
    })
    if (outcome) return outcome
  }

  const message = "The change still failed verification after the repair budget. The app is unchanged."
  emit("needs_user", message)
  return { state: "needs_user", reason: "exhausted", message, attempts }
}
