// The phone runtime's compiler, off the API's main thread: Babel is synchronous, and a project compiled cold (its first
// open, or the first phone back after a restart) took about 9 s a platform, during which every user's requests waited
// (measured 2026-12-25). One thread, started on first use and kept; one that dies fails its batches and is replaced on
// the next one.

import { fileURLToPath } from "node:url"
import type { Worker } from "node:worker_threads"

import { spawnWorkerThread } from "../../worker-thread"
import type { CompileOptions } from "./compile-core"
import type { CompileJob, CompileReply } from "./compile-worker"

// scripts/build.mjs puts compile-worker.js beside the server bundle; from source (dev, tests) the TypeScript file runs through tsx.
const WORKER_FILE = fileURLToPath(new URL(import.meta.url.endsWith(".js") ? "./compile-worker.js" : "./compile-worker.ts", import.meta.url))

type Pending = { resolve: (codes: string[]) => void; reject: (e: Error) => void }
let worker: { thread: Worker; pending: Map<number, Pending> } | null = null
let nextId = 0

function start() {
  const w = { thread: spawnWorkerThread(WORKER_FILE), pending: new Map<number, Pending>() }
  w.thread.on("message", (reply: CompileReply) => {
    w.pending.get(reply.id)?.resolve(reply.codes)
    w.pending.delete(reply.id)
    if (!w.pending.size) w.thread.unref()
  })
  const gone = (e?: unknown) => {
    if (worker === w) worker = null
    const error = new Error(`The compile thread stopped unexpectedly${e instanceof Error ? `: ${e.message}` : "."}`)
    for (const { reject } of w.pending.values()) reject(error)
    w.pending.clear()
  }
  w.thread.on("error", gone)
  w.thread.on("exit", () => gone())
  return w
}

/** Each file compiled for the runtime (a module that throws, for one Babel can't compile), in the same order. */
export function compileFiles(files: [file: string, source: string][], options: CompileOptions): Promise<string[]> {
  const w = (worker ??= start())
  const id = ++nextId
  // Held open only while a batch is pending: an idle thread alone must not keep the API (or a test run) alive.
  w.thread.ref()
  return new Promise((resolve, reject) => {
    w.pending.set(id, { resolve, reject })
    w.thread.postMessage({ id, files, options } satisfies CompileJob)
  })
}
