import { exportLoad } from "../device/build"
import { liveBundlerCount } from "../device/hot"
import { freeMemoryMb } from "../device/memory"
import { reportMessage } from "./monitoring"
import { runningRuns } from "../agent/dispatcher"
import { waitingRunCount } from "../agent/run-store"
import { takeVerifyLoad } from "../verify/pipeline"

const CHECK_EVERY_MS = 60_000
/** Below this the device limits (device/memory.ts) are already turning work away, and swapping is close. */
const LOW_MB = 300

export const isLowMemory = (freeMb: number) => freeMb < LOW_MB

export type MemoryStats = {
  rssMb: number
  freeMb: number
  livePreviews: number
  exportsRunning: number
  exportsWaiting: number
  runsRunning: number
  runsWaiting: number
  verify: ReturnType<typeof takeVerifyLoad>
}

// One line carries load as well as memory: queue lengths and verify times are what say when this box is too small
// (docs/architecture.md, scale-out triggers).
export const memoryLine = (s: MemoryStats) =>
  `[mem] api rss=${s.rssMb}MB free=${s.freeMb}MB live-previews=${s.livePreviews} exports=${s.exportsRunning} running, ${s.exportsWaiting} waiting` +
  ` runs=${s.runsRunning} running, ${s.runsWaiting} waiting verify=${s.verify.running} running, ${s.verify.finished}/min p90=${(s.verify.p90Ms / 1000).toFixed(1)}s max=${(s.verify.maxMs / 1000).toFixed(1)}s`

/** Logs the server's memory once a minute (watch it with journalctl), and reports when free memory runs low. */
export function startMemoryWatch() {
  const check = async () => {
    const { running, waiting } = exportLoad()
    // -1 when the database didn't answer: the memory half of the line still matters then.
    const runsWaiting = await waitingRunCount().catch(() => -1)
    const stats = {
      rssMb: Math.round(process.memoryUsage().rss / 1048576),
      freeMb: freeMemoryMb(),
      livePreviews: liveBundlerCount(),
      exportsRunning: running,
      exportsWaiting: waiting,
      runsRunning: runningRuns(),
      runsWaiting,
      verify: takeVerifyLoad(),
    }
    console.log(memoryLine(stats))
    // A fixed message, so the per-message rate limit in monitoring.ts applies.
    if (isLowMemory(stats.freeMb)) reportMessage(`Low memory: under ${LOW_MB} MB free on the server`)
  }
  setInterval(() => void check(), CHECK_EVERY_MS).unref()
}
