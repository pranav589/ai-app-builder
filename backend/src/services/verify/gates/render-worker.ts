// Entry point of the render gate's child process (render.ts starts it): runs each job it is sent in the jsdom window
// and answers with the result. It has no database, no keys and nothing to authenticate with, and it is the only place
// the AI-written screens are executed.

import type { GateResult, Workspace } from "@app/shared/verify/types"
import { outlineInWindow, renderInWindow, warmWindow } from "./render-core"

export type RenderJob = { id: number; ws: Workspace; changed?: string[]; crashFirstScreen: boolean } | { id: number; warm: true } | { id: number; outline: { ws: Workspace; screenPath: string } }
export type RenderReply = { id: number; result: GateResult }
export type OutlineReply = { id: number; outline: string }

process.on("message", (job: RenderJob) => {
  if ("outline" in job) {
    outlineInWindow(job.outline.ws, job.outline.screenPath).then(
      (outline) => process.send?.({ id: job.id, outline } satisfies OutlineReply),
      () => process.send?.({ id: job.id, outline: "" } satisfies OutlineReply)
    )
    return
  }
  if ("warm" in job) {
    const done = (ok: boolean) => process.send?.({ id: job.id, result: { gate: "render", ok, ms: 0, diagnostics: [] } } satisfies RenderReply)
    warmWindow().then(() => done(true), () => done(false))
    return
  }
  // A throw here is a crash: the API process sees this one exit and answers the check as failed.
  void renderInWindow(job.ws, job.changed, job.crashFirstScreen).then((result) => process.send?.({ id: job.id, result } satisfies RenderReply))
})

// The API process is the only thing that talks to this one; when it goes away, so does this.
process.on("disconnect", () => process.exit(0))
