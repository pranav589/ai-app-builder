import { AsyncLocalStorage } from "node:async_hooks"
import { randomUUID } from "node:crypto"

import { enqueue, tracingOn } from "./queue"
import type { SpanKind, SpanStatus } from "@app/shared/trace-types"

/** A span's content, held as given: the background writer serialises, masks and compresses it. */
export type SpanContent = { input?: unknown; output?: unknown }

export type SpanRecord = SpanContent & {
  id: string
  projectId: string
  turnId: string
  parentId: string | null
  kind: SpanKind
  name: string
  status: SpanStatus
  error?: string
  startedAt: number
  durationMs?: number
  /** How long it waited for a free slot. */
  queueMs?: number
  costInr?: number
  attrs?: Record<string, unknown>
}

export type SpanHandle = { set: (patch: Partial<Pick<SpanRecord, "name" | "status" | "error" | "input" | "output" | "attrs" | "queueMs" | "costInr">>) => void }

type Scope = { projectId: string; turnId: string; spanId: string; handle: SpanHandle; agent?: string }

const store = new AsyncLocalStorage<Scope>()
const idle: SpanHandle = { set: () => {} }

export const currentScope = (): Scope | undefined => store.getStore()

/** Runs `fn` as if no turn surrounded it: for work started by a turn but listed on its own. */
export const outsideTrace = <T>(fn: () => T): T => store.exit(fn)

/** Names the agent whose model calls `fn` makes: the HTTP request they go out in doesn't say. */
export function traceAgent<T>(agent: string, fn: () => T): T {
  const scope = store.getStore()
  return scope ? store.run({ ...scope, agent }, fn) : fn()
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 2000)

/**
 * Runs `fn` as one span, calling it synchronously. `open` also records the span when it starts, so a long one is
 * visible (with its finished children) while it runs.
 */
function record<T>(base: Omit<SpanRecord, "status" | "startedAt">, open: boolean, fn: (span: SpanHandle) => Promise<T>): Promise<T> {
  const span: SpanRecord = { ...base, status: "running", startedAt: Date.now() }
  if (open) enqueue({ type: "span", span: { ...span } })
  const handle: SpanHandle = { set: (patch) => Object.assign(span, patch, patch.attrs ? { attrs: { ...span.attrs, ...patch.attrs } } : {}) }
  const close = (failure?: unknown) => {
    if (failure !== undefined) Object.assign(span, { status: "error", error: messageOf(failure) })
    else if (span.status === "running") span.status = "ok"
    span.durationMs = Date.now() - span.startedAt
    enqueue({ type: "span", span })
  }
  return store.run({ projectId: span.projectId, turnId: span.turnId, spanId: span.id, handle }, () =>
    fn(handle).then(
      (value) => {
        close()
        return value
      },
      (e) => {
        close(e ?? "failed")
        throw e
      }
    )
  )
}

/** A step inside the current turn. Outside a turn (tests, scripts) `fn` just runs. */
export function traceSpan<T>(kind: SpanKind, name: string, fn: (span: SpanHandle) => Promise<T>, attrs?: Record<string, unknown>): Promise<T> {
  const scope = store.getStore()
  if (!scope || !tracingOn()) return fn(idle)
  return record({ id: randomUUID(), projectId: scope.projectId, turnId: scope.turnId, parentId: scope.spanId, kind, name, attrs }, kind === "step" || kind === "screen", fn)
}

/** The same for work that doesn't wait on anything. */
export function traceSync<T>(name: string, fn: () => T): T {
  const startedAt = Date.now()
  const result = fn()
  recordChild("step", name, { startedAt, durationMs: Date.now() - startedAt })
  return result
}

/** Adds to the span that is running now, from code that doesn't hold it. */
export const noteSpan: SpanHandle["set"] = (patch) => store.getStore()?.handle.set(patch)

/** Records a part of the current span that was timed elsewhere, such as in a worker process. */
export function recordChild(kind: SpanKind, name: string, part: { startedAt: number; durationMs: number } & Partial<SpanRecord>): void {
  const scope = store.getStore()
  if (!scope) return
  enqueue({ type: "span", span: { status: "ok", ...part, id: randomUUID(), projectId: scope.projectId, turnId: scope.turnId, parentId: scope.spanId, kind, name } })
}

/** Work that arrives piece by piece outside any run (a build's photos), kept together as one turn that grows with each piece. */
export type Batch = { projectId: string; turnId: string; name: string; startedAt: number }

export async function traceInBatch<T>(batch: Batch, kind: SpanKind, name: string, input: unknown, fn: (span: SpanHandle) => Promise<T>): Promise<T> {
  if (!tracingOn()) return fn(idle)
  const { projectId, turnId, startedAt } = batch
  const root = (status: SpanStatus) => enqueue({ type: "span", span: { id: turnId, projectId, turnId, parentId: null, kind: "turn", name: batch.name, status, startedAt, durationMs: Date.now() - startedAt } })
  root("running")
  try {
    return await record({ id: randomUUID(), projectId, turnId, parentId: turnId, kind, name, input }, false, fn)
  } finally {
    root("ok")
  }
}

/** One piece of work a project's trace lists on its own: an agent run, a repair, a design pick. Inside another turn it is a step of it. */
export function traceTurn<T>(projectId: string, turn: { name: string; turnId?: string; input?: unknown }, fn: (span: SpanHandle) => Promise<T>): Promise<T> {
  if (store.getStore()) return traceSpan("step", turn.name, fn)
  if (!tracingOn()) return fn(idle)
  const turnId = turn.turnId ?? randomUUID()
  return record({ id: turnId, projectId, turnId, parentId: null, kind: "turn", name: turn.name, input: turn.input }, true, fn)
}
