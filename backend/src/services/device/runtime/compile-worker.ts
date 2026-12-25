// Entry point of the phone runtime's compile thread (compile.ts starts it): compiles each batch it is sent and answers
// with the modules, in the same order.

import { parentPort } from "node:worker_threads"

import { compiledOrThrowing, pruneCompiled, type CompileOptions } from "./compile-core"

export type CompileJob = { id: number; files: [file: string, source: string][]; options: CompileOptions }
export type CompileReply = { id: number; codes: string[] }

parentPort?.on("message", (job: CompileJob) => {
  parentPort?.postMessage({ id: job.id, codes: job.files.map(([file, source]) => compiledOrThrowing(file, source, job.options)) } satisfies CompileReply)
})

pruneCompiled()
