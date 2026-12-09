// Entry point of the typecheck worker thread (typecheck.ts starts it): runs each check it is sent and answers with the
// result. A thread, not a child process like the render gate: it only reads type declarations and never runs the
// AI-written code, so it needs no isolation, just to be off the API's main thread.

import { parentPort } from "node:worker_threads"

import type { GateResult, Workspace } from "@app/shared/verify/types"
import { checkProject, evictIdleServices } from "./typecheck-core"

export type TypecheckJob = { id: number; ws: Workspace; changed?: string[]; projectKey: string }
export type TypecheckReply = { id: number; result: GateResult }

parentPort?.on("message", (job: TypecheckJob) => {
  parentPort?.postMessage({ id: job.id, result: checkProject(job.ws, job.changed, job.projectKey) } satisfies TypecheckReply)
})

setInterval(evictIdleServices, 60_000).unref()
