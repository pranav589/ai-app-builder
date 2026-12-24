import { executeRun } from "./execute"
import { claimQueuedRuns, pruneFinishedRuns } from "./run-store"

// Starts queued agent runs, at most AGENT_MAX_RUNS at once in this process; the rest wait in agent_runs, in order.
// Each run already bounds its own model calls and verify checks, so this cap is what keeps the box (memory, the
// model gateway's rate limit) from taking every build at once. Runs live in the database, so a restart picks up
// whatever was still waiting.

const POLL_MS = 2_000
const PRUNE_MS = 60 * 60_000

export const maxRuns = () => Math.max(1, Number(process.env.AGENT_MAX_RUNS) || 4)

let inflight = 0
let ticking = false
/** A wake that arrived during a tick: the tick goes round once more instead of leaving the run for the next poll. */
let again = false
let started = false

/** Runs this process is executing now. */
export const runningRuns = () => inflight

async function tick(): Promise<void> {
  if (ticking) {
    again = true
    return
  }
  ticking = true
  try {
    do {
      again = false
      const free = maxRuns() - inflight
      if (free <= 0) break
      for (const row of await claimQueuedRuns(free)) {
        inflight++
        void executeRun(row)
          .catch((e) => console.error("agent run failed", row.id, e))
          .finally(() => {
            inflight--
            wakeRunDispatcher()
          })
      }
    } while (again)
  } catch (e) {
    console.warn("agent run dispatch failed:", e instanceof Error ? e.message : e)
  } finally {
    ticking = false
  }
}

/** Looks for waiting runs now, e.g. right after one was queued, instead of at the next poll. */
export function wakeRunDispatcher(): void {
  if (started) void tick()
}

export function startRunDispatcher(): void {
  if (started) return
  started = true
  setInterval(() => void tick(), POLL_MS).unref()
  void tick()
  const prune = () => void pruneFinishedRuns().catch((e) => console.error("pruning agent runs failed", e))
  setInterval(prune, PRUNE_MS).unref()
  prune()
}
