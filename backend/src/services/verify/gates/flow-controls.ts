// The controls a plan's flows use are named by testID when the plan is written, and a new screen is told which ones are
// its own. This holds it to that, like a type: a screen without one is sent back while it is being written, instead of
// a flow failing later on a button it can't find.

import { importsOf, resolveProjectImport } from "@app/shared/app-project/project"
import { namesControl, type FlowControl } from "@app/shared/agent/flows"
import { isAppOwned } from "@app/shared/verify/ownership"
import type { Diagnostic, Workspace } from "@app/shared/verify/types"
import type { Gate } from "../pipeline"

/** A screen's code and that of the app's own files it is built from, directly or through one another. */
export function codeOf(ws: Workspace, path: string): string {
  const seen = new Set([path])
  for (const file of seen)
    for (const spec of importsOf(ws.files[file] ?? "")) {
      const found = resolveProjectImport(file, spec, ws.files)
      if (found && /\.tsx$/.test(found) && isAppOwned(found)) seen.add(found)
    }
  return [...seen].map((p) => ws.files[p] ?? "").join("\n")
}

export function flowControlsGate(path: string, controls: FlowControl[]): Gate {
  return function flowControls(ws: Workspace) {
    const t0 = performance.now()
    const code = codeOf(ws, path)
    const diagnostics: Diagnostic[] = controls
      .filter((c) => !namesControl(code, c.id))
      .map((c) => ({
        gate: "policy",
        code: "missing_control",
        severity: "error",
        file: path,
        message: `The user flows ${c.kind === "press" ? "press a control" : "type into a field"} on this screen with testID="${c.id}", and nothing here has it. Put testID="${c.id}" (written literally) on ${c.kind === "press" ? "the button, row, chip or switch" : "the text field"} that does this.`,
      }))
    return { gate: "policy", ok: !diagnostics.length, ms: performance.now() - t0, diagnostics }
  }
}
