import { exportLoad } from "../device/build"
import { liveBundlerCount } from "../device/hot"
import { freeMemoryMb } from "../device/memory"
import { reportMessage } from "./monitoring"

const CHECK_EVERY_MS = 60_000
/** Below this the device limits (device/memory.ts) are already turning work away, and swapping is close. */
const LOW_MB = 300

export const isLowMemory = (freeMb: number) => freeMb < LOW_MB

export type MemoryStats = { rssMb: number; freeMb: number; livePreviews: number; exportsRunning: number; exportsWaiting: number }

export const memoryLine = (s: MemoryStats) =>
  `[mem] api rss=${s.rssMb}MB free=${s.freeMb}MB live-previews=${s.livePreviews} exports=${s.exportsRunning} running, ${s.exportsWaiting} waiting`

/** Logs the server's memory once a minute (watch it with journalctl), and reports when free memory runs low. */
export function startMemoryWatch() {
  const check = () => {
    const { running, waiting } = exportLoad()
    const stats = { rssMb: Math.round(process.memoryUsage().rss / 1048576), freeMb: freeMemoryMb(), livePreviews: liveBundlerCount(), exportsRunning: running, exportsWaiting: waiting }
    console.log(memoryLine(stats))
    // A fixed message, so the per-message rate limit in monitoring.ts applies.
    if (isLowMemory(stats.freeMb)) reportMessage(`Low memory: under ${LOW_MB} MB free on the server`)
  }
  setInterval(check, CHECK_EVERY_MS).unref()
}
