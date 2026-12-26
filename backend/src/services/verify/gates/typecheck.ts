// The typecheck gate. The check itself (typecheck-core.ts) is synchronous and a project's first one takes over a
// second, so it runs in a worker thread: on the main thread it froze every user's requests and streams meanwhile
// (8 s for six projects checked at once, measured 2026-12-09). Up to gateConcurrency() workers run side by side. A
// project always goes to the same one, which keeps its warm LanguageService. Each worker is started on first use and
// reused; one that dies fails the checks it had and is replaced on the next one.

import { fileURLToPath } from "node:url"
import type { Worker } from "node:worker_threads"

import type { GateResult, Workspace } from "@app/shared/verify/types"
import type { TypecheckJob, TypecheckReply } from "./typecheck-worker"
import { gateConcurrency } from "./concurrency"
import { spawnWorkerThread } from "../../worker-thread"
import { idleRelease } from "../../idle-release"

// A thread with no checks for this long has dropped every warm service anyway (typecheck-core.ts evicts them after the
// same 3 minutes), yet still holds its parse of the type bundle, about 0.25 GB: so the thread itself is stopped.
const IDLE_MS = 3 * 60 * 1000

// scripts/build.mjs puts typecheck-worker.js beside the server bundle; from source (dev, tests) the TypeScript file runs through tsx.
const WORKER_FILE = fileURLToPath(new URL(import.meta.url.endsWith(".js") ? "./typecheck-worker.js" : "./typecheck-worker.ts", import.meta.url))

type Pending = (result: GateResult) => void

type Thread = { thread: Worker; pending: Map<number, Pending> }

const workers: (Thread | null)[] = []
let nextId = 0

/** The worker a project's checks go to: the same one every time, so its warm LanguageService is reused. */
function slotOf(projectKey: string): number {
  let h = 0
  for (const c of projectKey) h = (h * 31 + c.charCodeAt(0)) | 0
  return Math.abs(h) % gateConcurrency()
}

const failed = (message: string): GateResult => ({ gate: "tsc", ok: false, ms: 0, diagnostics: [{ gate: "tsc", code: "tsc_crash", severity: "error", message }] })

function startWorker(slot: number): Thread {
  const w = {
    thread: spawnWorkerThread(WORKER_FILE),
    pending: new Map<number, Pending>(),
  }
  const idle = idleRelease(IDLE_MS, () => {
    if (w.pending.size || workers[slot] !== w) return
    workers[slot] = null
    void w.thread.terminate()
  })
  w.thread.on("message", (reply: TypecheckReply) => {
    w.pending.get(reply.id)?.(reply.result)
    w.pending.delete(reply.id)
    if (w.pending.size) return
    w.thread.unref()
    idle.touch()
  })
  const gone = (e?: unknown) => {
    if (workers[slot] === w) workers[slot] = null
    const message = `The type check stopped unexpectedly${e instanceof Error ? `: ${e.message}` : "."}`
    for (const settle of w.pending.values()) settle(failed(message))
    w.pending.clear()
  }
  w.thread.on("error", gone)
  w.thread.on("exit", () => gone())
  return w
}

/** `projectKey` identifies which warm LanguageService to reuse; omit it only for one-off checks (e.g. tests). */
export function typecheckGate(ws: Workspace, changed?: string[], projectKey = "default"): Promise<GateResult> {
  const slot = slotOf(projectKey)
  const w = (workers[slot] ??= startWorker(slot))
  const id = ++nextId
  // Held open only while a check is pending: an idle worker alone must not keep the API (or a test run) alive.
  w.thread.ref()
  return new Promise((resolve) => {
    w.pending.set(id, resolve)
    w.thread.postMessage({ id, ws, changed, projectKey } satisfies TypecheckJob)
  })
}
