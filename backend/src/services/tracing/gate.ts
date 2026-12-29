import type { GateResult } from "@app/shared/verify/types"
import { recordChild, traceSpan } from "./context"

/** One verification gate: which files it looked at, everything it found (warnings too), and its parts when it reports them. */
export function traceGate(name: string, files: string[] | undefined, run: () => GateResult | Promise<GateResult>): Promise<GateResult> {
  return traceSpan("check", name, async (span) => {
    const asked = Date.now()
    const result = await run()
    for (const s of result.steps ?? []) recordChild("step", s.name, { startedAt: s.startedAt, durationMs: Math.round(s.ms), ...(s.problems && { status: "error", error: `${s.problems} problem(s)` }) })
    span.set({
      name: result.gate,
      input: { files: files ?? "every file" },
      output: result.diagnostics,
      attrs: { workMs: Math.round(result.ms) },
      // The type check runs in a worker that only says how long the check took: the rest was its line.
      ...(result.gate === "tsc" && { queueMs: Math.max(0, Math.round(Date.now() - asked - result.ms)) }),
      ...(!result.ok && { status: "error", error: result.diagnostics.find((d) => d.severity === "error")?.message ?? "The check failed." }),
    })
    return result
  })
}
