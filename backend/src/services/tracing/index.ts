import { flushTraces, startQueue } from "./queue"
import { pruneTraces, writeSpans } from "./store"

export { traceAgent, traceSpan, traceTurn, type SpanHandle } from "./context"
export { stampQueued, traceFetch } from "./fetch"

const PRUNE_MS = 6 * 60 * 60_000
const SHUTDOWN_MS = 3_000

/** Turns tracing on for this server, unless AGENT_TRACING=off. */
export function startTracing(): void {
  if (process.env.AGENT_TRACING?.trim().toLowerCase() === "off") return
  startQueue(writeSpans)
  const prune = () => void pruneTraces().catch((e) => console.error("pruning traces failed", e))
  setInterval(prune, PRUNE_MS).unref()
  prune()
}

/** Writes what is still queued before the process ends, without holding it up for long. */
export const stopTracing = (): Promise<unknown> => Promise.race([flushTraces(), new Promise((r) => setTimeout(r, SHUTDOWN_MS).unref())])
