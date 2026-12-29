// What the admin's agent traces (GET /api/admin/traces) answer.

/** `browser`: work in Chromium. `db`: a read or write of the platform database. `image`: a photo being made. */
export type SpanKind = "turn" | "step" | "screen" | "llm" | "check" | "browser" | "db" | "image"
export type SpanStatus = "running" | "ok" | "error"

export type TraceToolCall = { name: string; arguments: string }

export interface TraceTotals {
  calls: number
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  costInr: number
}

export interface TraceSession extends TraceTotals {
  projectId: string
  projectName: string | null
  ownerEmail: string | null
  turns: number
  errors: number
  lastAt: string
}

export interface TraceSpan {
  id: string
  turnId: string
  parentId: string | null
  kind: SpanKind
  name: string
  status: SpanStatus
  error: string | null
  startedAt: string
  durationMs: number | null
  queueMs: number | null
  firstTokenMs: number | null
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
  cachedTokens: number | null
  reasoningTokens: number | null
  costInr: number | null
  finishReason: string | null
  /** The start of what the span was given, for the turn list. */
  preview: string | null
}

export interface TraceSessionDetail {
  projectId: string
  projectName: string | null
  ownerEmail: string | null
  /** Every span of the latest turns, oldest first. */
  spans: TraceSpan[]
  /** Older turns exist that aren't included. */
  truncated: boolean
}

/** One span with its content. `input` is the list of messages for a model call. Content is gone after 14 days. */
export interface TraceSpanDetail {
  span: TraceSpan
  attrs: Record<string, unknown>
  input: string[]
  tools: string | null
  output: string | null
}

export interface TraceStat extends TraceTotals {
  agent: string
  model: string | null
  failures: number
  p50Ms: number
  p95Ms: number
}

export interface TraceStats {
  days: number
  rows: TraceStat[]
  queue: { waiting: number; bytes: number; dropped: number }
}
