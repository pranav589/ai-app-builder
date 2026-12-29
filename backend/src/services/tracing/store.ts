// Writes queued spans to agent_spans. Content is stored once by hash in trace_blobs: an agent's instructions are the
// same on every call, and a repair resends the whole conversation.

import { createHash } from "node:crypto"
import { promisify } from "node:util"
import { gzip } from "node:zlib"
import { and, isNotNull, lt, sql } from "drizzle-orm"

import { agentSpans, db, traceBlobs, type SpanContentRefs } from "@/db"
import { maskContent } from "./mask"
import { parseCall } from "./parse"
import type { SpanRecord } from "./context"
import type { ModelCall, TraceEntry } from "./queue"

/** Content (what was sent and answered) is kept this long; the numbers around it longer. */
const CONTENT_DAYS = 14
const SPAN_DAYS = 90
const PREVIEW_CHARS = 200

const compress = promisify(gzip)

type Blob = { hash: string; text: string }

/** One value that can't be written as JSON must not lose the rest of its batch. */
function textOf(value: unknown): string {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return "[content that can't be shown]"
  }
}

function blobOf(value: unknown): Blob {
  const text = maskContent(textOf(value))
  return { hash: createHash("sha256").update(text).digest("hex"), text }
}

type Row = typeof agentSpans.$inferInsert

function rowOf(span: SpanRecord, blobs: Map<string, string>): Row {
  const keep = (value: unknown) => {
    const blob = blobOf(value)
    blobs.set(blob.hash, blob.text)
    return blob.hash
  }
  const refs: SpanContentRefs = {}
  if (span.input !== undefined) refs.input = [keep(span.input)]
  if (span.output !== undefined) refs.output = keep(span.output)
  const preview = typeof span.input === "string" ? maskContent(span.input).slice(0, PREVIEW_CHARS) : undefined
  return {
    id: span.id,
    projectId: span.projectId,
    turnId: span.turnId,
    parentId: span.parentId,
    kind: span.kind,
    name: span.name,
    status: span.status,
    error: span.error ? maskContent(span.error) : null,
    startedAt: new Date(span.startedAt),
    durationMs: span.durationMs ?? null,
    queueMs: span.queueMs ?? null,
    costInr: span.costInr ?? null,
    attrs: { ...span.attrs, ...(preview !== undefined && { preview }) },
    content: refs,
  }
}

function modelRowOf(call: ModelCall, blobs: Map<string, string>): Row {
  const parsed = parseCall(call.request, call.reply)
  const usage = parsed.usage
  const row = rowOf({ ...call, input: undefined, output: undefined }, blobs)
  const keep = (value: unknown) => {
    const blob = blobOf(value)
    blobs.set(blob.hash, blob.text)
    return blob.hash
  }
  const failed = call.status === "error" || !!parsed.error
  return {
    ...row,
    status: failed ? "error" : "ok",
    error: parsed.error ? maskContent(parsed.error).slice(0, 2000) : row.error,
    queueMs: call.queueMs ?? null,
    firstTokenMs: call.firstTokenMs ?? null,
    model: parsed.model ?? null,
    inputTokens: usage?.prompt_tokens ?? null,
    outputTokens: usage?.completion_tokens ?? null,
    cachedTokens: usage?.prompt_tokens_details?.cached_tokens ?? null,
    reasoningTokens: usage?.completion_tokens_details?.reasoning_tokens ?? null,
    costInr: typeof usage?.cost === "number" ? usage.cost : null,
    finishReason: parsed.finishReason ?? null,
    attrs: { ...row.attrs, settings: parsed.settings },
    content: {
      input: parsed.messages.map(keep),
      ...(parsed.tools !== undefined && { tools: keep(parsed.tools) }),
      output: keep({ text: parsed.text, toolCalls: parsed.toolCalls }),
    },
  }
}

export async function writeSpans(entries: TraceEntry[]): Promise<void> {
  const blobs = new Map<string, string>()
  // A span queued twice (opened, then closed) is written once, as it ended: an insert can't update one row twice.
  const rows = new Map<string, Row>()
  for (const entry of entries) rows.set(entry.span.id, entry.type === "model" ? modelRowOf(entry.span, blobs) : rowOf(entry.span, blobs))

  if (blobs.size) {
    const values = await Promise.all([...blobs].map(async ([hash, text]) => ({ hash, data: await compress(text) })))
    await db.insert(traceBlobs).values(values).onConflictDoUpdate({ target: traceBlobs.hash, set: { lastUsedAt: sql`now()` } })
  }
  const later = (column: string) => sql.raw(`excluded."${column}"`)
  await db
    .insert(agentSpans)
    .values([...rows.values()])
    .onConflictDoUpdate({
      target: agentSpans.id,
      set: { name: later("name"), status: later("status"), error: later("error"), durationMs: later("duration_ms"), queueMs: later("queue_ms"), costInr: later("cost_inr"), attrs: later("attrs"), content: later("content") },
    })
}

export async function pruneTraces(): Promise<void> {
  const ago = (days: number) => sql`now() - make_interval(days => ${days})`
  await db.delete(agentSpans).where(lt(agentSpans.startedAt, ago(SPAN_DAYS)))
  await db.update(agentSpans).set({ content: null }).where(and(isNotNull(agentSpans.content), lt(agentSpans.startedAt, ago(CONTENT_DAYS))))
  await db.delete(traceBlobs).where(lt(traceBlobs.lastUsedAt, ago(CONTENT_DAYS)))
}
