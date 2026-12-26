import { randomBytes } from "node:crypto"
import { EventEmitter } from "node:events"
import { and, asc, desc, eq, gt, inArray, lt, sql } from "drizzle-orm"

import { agentEvents, agentRuns, db, projects, type AgentRunRow, type AgentRunStatus } from "@/db"
import { foldSnapshot, type LiveRun } from "./registry"
import { sseEvent, sseHeaders } from "@/lib/http/sse"
import type { AgentEvent } from "@app/shared/agent/types"
import type { BackendProviderId } from "@app/shared/app-backend/providers"

// Agent runs live in Postgres, so the browser can stream them, reconnect, or follow
// them from a second tab, and a restart can't leave a project locked:
//
//   browser ── POST /agent ──> queued run row ──> dispatcher claims it ── executeRun
//      ^                                                                    │ appends
//      └── SSE: follow agent_events by seq <──────────────────────────────────┘
//
// The dispatcher (dispatcher.ts) caps how many runs go at once; the rest wait in the
// table, in order. The running process holds the run with a heartbeat; a run whose
// heartbeat stops is treated as dead, so a crash never locks a project for good.

export const HEARTBEAT_MS = 15_000
/** A running run without a heartbeat for this long is dead. */
const STALE_RUNNING_S = 90
/** A run still waiting in the queue after this long gives up (the server was down, or the queue never moved). */
const STALE_QUEUED_S = 15 * 60
/** Finished runs (and their events) are kept this long. */
const KEEP_FINISHED_S = 2 * 24 * 3600

const ACTIVE: AgentRunStatus[] = ["queued", "running"]
const FINISHED: AgentRunStatus[] = ["succeeded", "failed", "cancelled"]

export type RunInput = {
  task: "plan" | "generate" | "backend"
  action: "start" | "resume" | "message" | "approve" | "backend"
  /** For "backend": which provider, the services to deploy, and whose account to use. */
  provider?: BackendProviderId
  services?: string[]
  userId?: string
  /** The creator's IANA timezone, which the sample times the AI writes are given in. */
  timeZone?: string
}

const newId = () => `run-${Date.now()}-${randomBytes(4).toString("hex")}`
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } }
  return err?.code === "23505" || err?.cause?.code === "23505"
}

const staleCondition = sql`(
  (${agentRuns.status} = 'running' and coalesce(${agentRuns.heartbeatAt}, ${agentRuns.createdAt}) < now() - make_interval(secs => ${STALE_RUNNING_S}))
  or (${agentRuns.status} = 'queued' and ${agentRuns.createdAt} < now() - make_interval(secs => ${STALE_QUEUED_S}))
)`

// ---------------------------------------------------------------- lock

/** The tasks of this user's runs that are going right now, in any of their projects (a dead worker's run doesn't count). */
export async function runningTasksOf(userId: string): Promise<RunInput["task"][]> {
  const rows = await db
    .select({ input: agentRuns.input })
    .from(agentRuns)
    .innerJoin(projects, eq(projects.id, agentRuns.projectId))
    .where(and(eq(projects.userId, userId), eq(agentRuns.kind, "agent"), inArray(agentRuns.status, ACTIVE), sql`not ${staleCondition}`))
  return rows.flatMap((r) => ((r.input as RunInput | null)?.task ? [(r.input as RunInput).task] : []))
}

export async function activeRun(projectId: string): Promise<AgentRunRow | null> {
  const [row] = await db
    .select()
    .from(agentRuns)
    // A run whose worker died is still marked active until something expires it; counting it here would turn the
    // project away ("still working") forever, since openRun is what clears it and openRun is never reached.
    .where(and(eq(agentRuns.projectId, projectId), inArray(agentRuns.status, ACTIVE), sql`not ${staleCondition}`))
    .limit(1)
  return row ?? null
}

/**
 * Deletes finished runs older than KEEP_FINISHED_S, with their events (cascade), across every project. Pruning only
 * when a project starts its next run kept the logs of every project nobody opened again: in production that was
 * nearly all of agent_events.
 */
export async function pruneFinishedRuns(): Promise<number> {
  const rows = await db
    .delete(agentRuns)
    .where(and(inArray(agentRuns.status, FINISHED), lt(agentRuns.createdAt, sql`now() - make_interval(secs => ${KEEP_FINISHED_S})`)))
    .returning({ id: agentRuns.id })
  return rows.length
}

/**
 * Takes the project's single run slot. Returns null when another run is
 * active. Dead runs are cleared first.
 */
export async function openRun(projectId: string, kind: "agent" | "repair" | "canvas-edit", input?: RunInput): Promise<AgentRunRow | null> {
  const insert = async () => {
    try {
      const [row] = await db
        .insert(agentRuns)
        .values({
          id: newId(),
          projectId,
          kind,
          input: input ?? null,
          // A repair or canvas edit runs right here, so it starts out running.
          status: kind === "repair" || kind === "canvas-edit" ? "running" : "queued",
          heartbeatAt: kind === "repair" || kind === "canvas-edit" ? new Date() : null,
          startedAt: kind === "repair" || kind === "canvas-edit" ? new Date() : null,
        })
        .returning()
      return row
    } catch (e) {
      if (isUniqueViolation(e)) return null
      throw e
    }
  }
  const row = await insert()
  if (row) return row
  // The slot is taken: it may belong to a dead run. Checking only now keeps the
  // common, uncontended start to one round trip on the remote database.
  await expireStaleRuns(projectId)
  return insert()
}

const waiting = sql`${agentRuns.kind} = 'agent' and ${agentRuns.status} = 'queued' and ${agentRuns.createdAt} >= now() - make_interval(secs => ${STALE_QUEUED_S})`

/** Takes up to `limit` waiting runs, oldest first. skip locked keeps two servers from taking the same one. */
export async function claimQueuedRuns(limit: number): Promise<AgentRunRow[]> {
  const next = db.select({ id: agentRuns.id }).from(agentRuns).where(waiting).orderBy(asc(agentRuns.createdAt)).limit(limit).for("update", { skipLocked: true })
  return db
    .update(agentRuns)
    .set({ status: "running", startedAt: sql`now()`, heartbeatAt: sql`now()`, attempts: sql`${agentRuns.attempts} + 1` })
    .where(and(inArray(agentRuns.id, next), eq(agentRuns.status, "queued")))
    .returning()
}

/** Runs waiting for a slot, across every server. */
export async function waitingRunCount(): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(agentRuns).where(waiting)
  return row?.n ?? 0
}

/** How many waiting runs were queued before this one. */
async function runsAhead(run: AgentRunRow): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(agentRuns)
    .where(and(waiting, lt(agentRuns.createdAt, run.createdAt)))
  return row?.n ?? 0
}

/** The runs this process is working on, with what stops each one's heartbeat. */
const held = new Map<string, () => void>()

/** Keeps the run alive while it works. */
export function holdRun(runId: string) {
  const beat = () =>
    db
      .update(agentRuns)
      .set({ heartbeatAt: sql`now()` })
      .where(and(eq(agentRuns.id, runId), eq(agentRuns.status, "running")))
      .catch((e) => console.error("agent run heartbeat failed", runId, e))
  const timer = setInterval(beat, HEARTBEAT_MS)
  const release = () => {
    clearInterval(timer)
    held.delete(runId)
  }
  held.set(runId, release)
  return release
}

const STOPPED_MESSAGE = "The server restarted while this was running. Retry to pick up where it left off."

/**
 * For a clean shutdown (a deploy, a restart): ends this process's runs now, so each project shows its Retry button
 * at once instead of after a dead heartbeat times out. Nothing is resumed on its own: a project is only picked up
 * again when its owner retries, which keeps a restart from spending on builds nobody is watching.
 */
export async function failHeldRuns(): Promise<number> {
  const ids = [...held.keys()]
  for (const release of [...held.values()]) release()
  let failed = 0
  for (const id of ids) if (await failRun(id, "stopped: the server shut down", STOPPED_MESSAGE, "active")) failed++
  return failed
}

export async function finishRun(runId: string, status: Exclude<AgentRunStatus, "queued" | "running">, error?: string) {
  await db
    .update(agentRuns)
    .set({ status, error: error?.slice(0, 2000) ?? null, finishedAt: sql`now()` })
    .where(and(eq(agentRuns.id, runId), inArray(agentRuns.status, ACTIVE)))
}

/**
 * Fails a run on behalf of a dead worker: the conditional update makes sure
 * only one caller wins, and only the winner writes the closing events.
 */
async function failRun(runId: string, reason: string, message: string, only: "stale" | "queued" | "active") {
  const [row] = await db
    .update(agentRuns)
    .set({ status: "failed", error: reason.slice(0, 2000), finishedAt: sql`now()` })
    .where(
      and(
        eq(agentRuns.id, runId),
        only === "stale" ? and(inArray(agentRuns.status, ACTIVE), staleCondition) : only === "active" ? inArray(agentRuns.status, ACTIVE) : eq(agentRuns.status, "queued")
      )
    )
    .returning({ id: agentRuns.id })
  if (!row) return false
  const seq = await lastSeq(runId)
  await db.insert(agentEvents).values([
    { runId, seq: seq + 1, event: { type: "error", message, retryable: true, free: true } satisfies AgentEvent },
    { runId, seq: seq + 2, event: { type: "done" } satisfies AgentEvent },
  ])
  return true
}

export const DEAD_MESSAGE = "The agent stopped responding. Retry to pick up where it left off."

async function expireStaleRuns(projectId: string) {
  const stale = await db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(and(eq(agentRuns.projectId, projectId), inArray(agentRuns.status, ACTIVE), staleCondition))
  for (const r of stale) await failRun(r.id, "stale: no heartbeat", DEAD_MESSAGE, "stale")
}

export async function failQueuedRun(runId: string, reason: string, message: string) {
  return failRun(runId, reason, message, "queued")
}

// ---------------------------------------------------------------- events

async function lastSeq(runId: string) {
  const [row] = await db
    .select({ seq: agentEvents.seq })
    .from(agentEvents)
    .where(eq(agentEvents.runId, runId))
    .orderBy(desc(agentEvents.seq))
    .limit(1)
  return row?.seq ?? 0
}

const FLUSH_MS = 120

/**
 * Same-process wakeups: a flush tells a run's SSE followers to read now instead
 * of waiting out their poll interval. The rows stay the source of truth; a
 * follower that connects after a restart still finds them by polling.
 */
const flushed = new EventEmitter().setMaxListeners(0)

function eventsOrTimeout(runId: string, ms: number) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      flushed.off(runId, done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    flushed.on(runId, done)
  })
}

/**
 * The LiveRun the orchestrator emits into. Events are batched every
 * FLUSH_MS: consecutive text/code deltas are merged into one row and a status
 * line only keeps its latest value, so the stream carries what changed rather
 * than a row per token.
 */
export async function createEventSink(runId: string, projectId: string) {
  let seq = await lastSeq(runId)
  let buf: AgentEvent[] = []
  let timer: ReturnType<typeof setTimeout> | null = null
  let chain: Promise<void> = Promise.resolve()
  let lastStatus: string | null = null

  const push = (e: AgentEvent) => {
    const last = buf[buf.length - 1]
    if (e.type === "text" && last?.type === "text" && last.id === e.id) {
      buf[buf.length - 1] = { ...last, delta: last.delta + e.delta }
    } else if (e.type === "screen_delta" && last?.type === "screen_delta" && last.id === e.id) {
      buf[buf.length - 1] = { ...last, delta: last.delta + e.delta }
    } else if (e.type === "status" && last?.type === "status") {
      buf[buf.length - 1] = e
    } else {
      buf.push(e)
    }
  }

  const flush = () => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!buf.length) return chain
    const rows = buf.map((event) => ({ runId, seq: ++seq, event }))
    buf = []
    chain = chain.then(async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          await db.insert(agentEvents).values(rows)
          flushed.emit(runId)
          return
        } catch (e) {
          if (attempt >= 2) {
            console.error("saving agent events failed", runId, e)
            return
          }
          await sleep(300 * (attempt + 1))
        }
      }
    })
    return chain
  }

  const run: LiveRun & { close: () => Promise<void> } = {
    projectId,
    runId,
    emit(e) {
      // The same status line twice in a row says nothing new.
      if (e.type === "status") {
        if (e.text === lastStatus) return
        lastStatus = e.text
      }
      push(e)
      if (e.type === "done" || e.type === "error") void flush()
      else timer ??= setTimeout(() => void flush(), FLUSH_MS)
    },
    close: () => flush(),
  }
  return run
}

/** A LiveRun that drops its events (repairs report through their HTTP answer). */
export const silentRun = (projectId: string, runId?: string): LiveRun => ({ projectId, runId, emit() {} })

// ---------------------------------------------------------------- streaming to the browser

const encoder = new TextEncoder()
const sse = (e: AgentEvent) => sseEvent(e)
const SSE_HEADERS = sseHeaders

export function eventStreamResponse(events: AgentEvent[]) {
  return new Response(new Uint8Array(events.flatMap((e) => [...sse(e)])), { headers: SSE_HEADERS })
}

/**
 * A text/event-stream that follows a run's events until its "done" event or
 * the browser leaves. A new run is streamed from the start; joining a run
 * already under way sends one snapshot, then everything after it.
 */
export function streamRun(runId: string, opts: { join: boolean; signal?: AbortSignal }) {
  let stop = () => {}
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false
      const close = () => {
        if (closed) return
        closed = true
        stop()
        try {
          controller.close()
        } catch {}
      }
      const send = (e: AgentEvent) => {
        if (closed) return
        try {
          controller.enqueue(sse(e))
        } catch {
          close()
        }
      }
      // Keeps proxies from closing a stream that is waiting on a slow model.
      const ping = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"))
        } catch {
          close()
        }
      }, 15_000)
      const onAbort = () => close()
      opts.signal?.addEventListener("abort", onAbort)
      stop = () => {
        clearInterval(ping)
        opts.signal?.removeEventListener("abort", onAbort)
      }

      void follow(runId, opts.join, send, () => closed).finally(close)
    },
    cancel() {
      stop()
    },
  })
  return new Response(stream, { headers: SSE_HEADERS })
}

async function follow(runId: string, join: boolean, send: (e: AgentEvent) => void, isClosed: () => boolean) {
  let cursor = 0
  if (join) {
    const rows = await db
      .select({ seq: agentEvents.seq, event: agentEvents.event })
      .from(agentEvents)
      .where(eq(agentEvents.runId, runId))
      .orderBy(asc(agentEvents.seq))
    const events = rows.map((r) => r.event as AgentEvent)
    if (events.some((e) => e.type === "done")) {
      // Finished between the lock check and now: replay the ending.
      for (const e of events.filter((e) => e.type === "phase" || e.type === "error" || e.type === "done").slice(-3)) send(e)
      return
    }
    const snap = foldSnapshot(events)
    send({ type: "snapshot", status: snap.status, message: snap.message, screen: snap.screen })
    cursor = rows.at(-1)?.seq ?? 0
  }

  let idleSince = Date.now()
  let lastCheck = 0
  let queuedText = ""
  let failures = 0

  while (!isClosed()) {
    let rows: { seq: number; event: unknown }[]
    try {
      rows = await db
        .select({ seq: agentEvents.seq, event: agentEvents.event })
        .from(agentEvents)
        .where(and(eq(agentEvents.runId, runId), gt(agentEvents.seq, cursor)))
        .orderBy(asc(agentEvents.seq))
        .limit(500)
      failures = 0
    } catch (e) {
      if (++failures >= 5) {
        console.error("following agent run failed", runId, e)
        send({ type: "error", message: "Lost the connection to the agent. It may still be working.", retryable: true })
        return
      }
      await sleep(1000)
      continue
    }

    for (const r of rows) {
      cursor = r.seq
      const e = r.event as AgentEvent
      send(e)
      if (e.type === "done") return
    }
    if (rows.length) {
      idleSince = Date.now()
      continue
    }

    // Nothing new: check on the run itself now and then.
    const now = Date.now()
    if (now - lastCheck > 3000) {
      lastCheck = now
      const [run] = await db.select().from(agentRuns).where(eq(agentRuns.id, runId)).limit(1)
      if (!run) {
        send({ type: "done" })
        return
      }
      if (FINISHED.includes(run.status)) {
        // The worker finished; its last events may land a moment after the row.
        if (now - (run.finishedAt?.getTime() ?? 0) > 5000) {
          send({ type: "done" })
          return
        }
      } else if (await expireIfStale(run)) {
        continue
      } else if (run.status === "queued" && now - run.createdAt.getTime() > 2000) {
        // A free slot is taken within milliseconds, so a run still waiting is in line behind others.
        const ahead = await runsAhead(run)
        const text = ahead ? `Busy right now: ${ahead} ${ahead === 1 ? "request" : "requests"} ahead of yours…` : "Busy right now: yours is next…"
        if (text !== queuedText) send({ type: "status", text: (queuedText = text) })
      }
    }
    // Poll quickly while the run is talking, slower while it is quiet.
    await eventsOrTimeout(runId, now - idleSince < 5000 ? 150 : 500)
  }
}

async function expireIfStale(run: AgentRunRow) {
  const age = (d: Date | null) => (Date.now() - (d ?? run.createdAt).getTime()) / 1000
  const stale = run.status === "running" ? age(run.heartbeatAt) > STALE_RUNNING_S : age(run.createdAt) > STALE_QUEUED_S
  return stale && failRun(run.id, "stale: no heartbeat", DEAD_MESSAGE, "stale")
}

