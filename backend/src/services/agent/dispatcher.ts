import { freeMemoryMb } from "../ops/memory-watch"
import { executeRun } from "./execute"
import { claimQueuedRuns, pruneFinishedRuns } from "./run-store"

// Starts queued agent runs while the server has memory for them, up to AGENT_MAX_RUNS at once in this process; the
// rest wait in agent_runs, in order. A run mostly waits on the model: the heavy checks (type check, render,
// responsive) have fixed pools of their own (verify/gates/concurrency.ts) and model calls a global cap
// (agent/config.ts), so free memory, not a fixed small number, is what limits runs. Runs live in the database, so a
// restart picks up whatever was still waiting.

const POLL_MS = 2_000
const PRUNE_MS = 60 * 60_000
/**
 * Memory set aside for each run started in one tick. A run's memory arrives after it starts, so without this one
 * reading taken before any of them grew would let the whole ceiling in at once (measured 2026-12-25: ~250 MB per run).
 */
const RUN_RESERVE_MB = 200

export const maxRuns = () => Math.max(1, Number(process.env.AGENT_MAX_RUNS) || 10)
/** Free memory a new run must leave behind. */
export const minFreeMb = () => Math.max(0, Number(process.env.AGENT_MIN_FREE_MB) || 800)

/**
 * How many more runs may start: under the ceiling, and each one leaving minFreeMb() after the reserve of those
 * started before it. With nothing running one always may, so a short box still works through its queue.
 */
export function runSlots(running: number, freeMb: number): number {
  const byMemory = freeMb >= minFreeMb() ? Math.floor((freeMb - minFreeMb()) / RUN_RESERVE_MB) + 1 : 0
  const slots = Math.max(0, Math.min(maxRuns() - running, byMemory))
  return running === 0 ? Math.max(1, slots) : slots
}

/** How long a started run keeps its reserve: about when its first model replies and checks have taken their memory. */
const WARMUP_MS = 60_000

let inflight = 0
/** Runs started less than WARMUP_MS ago that are still going: free memory doesn't show their share yet. */
let warming = 0
let ticking = false
/** A wake that arrived during a tick: the tick goes round once more instead of leaving the run for the next poll. */
let again = false
let started = false

/** Runs this process is executing now. */
export const runningRuns = () => inflight

/** How many runs could be going now: the ones running plus those memory and the ceiling would let in. */
export const runCapacity = () => inflight + runSlots(inflight, freeMemoryMb() - warming * RUN_RESERVE_MB)

async function tick(): Promise<void> {
  if (ticking) {
    again = true
    return
  }
  ticking = true
  try {
    do {
      again = false
      const free = runSlots(inflight, freeMemoryMb() - warming * RUN_RESERVE_MB)
      if (free <= 0) break
      for (const row of await claimQueuedRuns(free)) {
        inflight++
        warming++
        let warm = true
        const cool = () => {
          if (warm) warming--
          warm = false
        }
        setTimeout(cool, WARMUP_MS).unref()
        void executeRun(row)
          .catch((e) => console.error("agent run failed", row.id, e))
          .finally(() => {
            cool()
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
