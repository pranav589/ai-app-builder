// Traces leave the pipeline through this in-memory queue: adding one is an array push, and a background writer does
// the rest. Losing entries (a crash, a full queue, a database that is down) costs a gap in an admin page, never a build.

import type { SpanRecord } from "./context"

export type ModelCall = SpanRecord & {
  /** The request and reply exactly as they went over the wire, parsed by the writer. */
  request: string
  reply: Uint8Array[]
  queueMs?: number
  firstTokenMs?: number
}

export type TraceEntry = { type: "span"; span: SpanRecord } | { type: "model"; span: ModelCall }

export type TraceWriter = (entries: TraceEntry[]) => Promise<void>

const FLUSH_MS = 2_000
const FLUSH_AT = 200
const BATCH = 200
/** What waiting entries may hold before the oldest are dropped. */
export const MAX_QUEUE_BYTES = 50 * 1024 * 1024
const BASE_BYTES = 1_000

let writer: TraceWriter | null = null
let timer: NodeJS.Timeout | null = null
let queue: { entry: TraceEntry; bytes: number; retried?: boolean }[] = []
let queuedBytes = 0
let dropped = 0
let flushing: Promise<void> | null = null

/** Off until the server starts the writer, and for good with AGENT_TRACING=off. */
export const tracingOn = () => writer !== null

export const queueStats = () => ({ waiting: queue.length, bytes: queuedBytes, dropped })

/** Roughly what a value holds, without serialising it: this runs in the pipeline's own time. */
function sizeOf(value: unknown, depth = 0): number {
  if (typeof value === "string") return value.length
  // The depth stop is for an object that contains itself: tracing must never throw into the pipeline.
  if (typeof value !== "object" || value === null || depth > 8) return 8
  if (ArrayBuffer.isView(value)) return value.byteLength
  let size = 0
  for (const v of Object.values(value)) size += sizeOf(v, depth + 1)
  return size
}

function bytesOf({ type, span }: TraceEntry): number {
  if (type === "model") return BASE_BYTES + (span as ModelCall).request.length + (span as ModelCall).reply.reduce((n, c) => n + c.length, 0)
  return BASE_BYTES + sizeOf(span.input) + sizeOf(span.output)
}

export function enqueue(entry: TraceEntry): void {
  if (!writer) return
  const bytes = bytesOf(entry)
  queue.push({ entry, bytes })
  queuedBytes += bytes
  while (queuedBytes > MAX_QUEUE_BYTES && queue.length) {
    queuedBytes -= queue.shift()!.bytes
    dropped++
  }
  if (queue.length >= FLUSH_AT) setImmediate(() => void flushTraces())
}

async function drain(): Promise<void> {
  while (writer && queue.length) {
    const batch = queue.splice(0, BATCH)
    queuedBytes -= batch.reduce((n, q) => n + q.bytes, 0)
    try {
      await writer(batch.map((q) => q.entry))
    } catch (e) {
      console.warn("writing traces failed", e instanceof Error ? e.message : e)
      // One more try on the next flush, then they are given up.
      const again = batch.filter((q) => !q.retried)
      dropped += batch.length - again.length
      queue.unshift(...again.map((q) => ({ ...q, retried: true })))
      queuedBytes += again.reduce((n, q) => n + q.bytes, 0)
      return
    }
  }
}

/** Writes what is waiting. One drain runs at a time. */
export function flushTraces(): Promise<void> {
  return (flushing ??= drain().finally(() => (flushing = null)))
}

export function startQueue(write: TraceWriter): void {
  if (writer) return
  writer = write
  timer = setInterval(() => void flushTraces(), FLUSH_MS)
  timer.unref()
}

/** For tests. */
export function stopQueue(): void {
  if (timer) clearInterval(timer)
  writer = null
  timer = null
  queue = []
  queuedBytes = 0
  dropped = 0
}
