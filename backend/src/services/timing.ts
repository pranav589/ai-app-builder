import { appendFileSync } from "node:fs"

/**
 * One grep-able line per measured step (`[timing] <scope> <step> <ms>ms ...`),
 * so a whole run's latency breakdown can be pulled out of the server log
 * with `grep '\[timing\]'` without a tracing dependency. TIMING_LOG_FILE also
 * appends each line to that file, for profiling a server whose stdout you
 * can't read (e.g. one started by `npm run dev` in another terminal).
 */
export function logTiming(scope: string, step: string, ms: number, extra?: string) {
  const line = `[timing] ${scope} ${step} ${Math.round(ms)}ms${extra ? ` ${extra}` : ""}`
  console.info(line)
  const file = process.env.TIMING_LOG_FILE
  if (!file || file === brokenFile) return
  try {
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`)
  } catch (e) {
    // A log file the server can't write (a path from another machine's .env) must not fail the request being timed.
    brokenFile = file
    console.warn(`[timing] can't write TIMING_LOG_FILE ${file}, logging to stdout only: ${e instanceof Error ? e.message : String(e)}`)
  }
}

let brokenFile: string | undefined
