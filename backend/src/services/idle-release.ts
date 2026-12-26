/**
 * Calls `release` once `ms` pass after the last `touch()`. The checkers (type-check threads, render processes, the
 * browser, the compile thread) each hold a few hundred MB once started; this gives that back when nobody is building.
 * `release` must re-check that nothing is in flight, and whatever it stops must start again on its next use.
 */
export function idleRelease(ms: number, release: () => void) {
  let timer: NodeJS.Timeout | undefined
  return {
    touch() {
      clearTimeout(timer)
      timer = setTimeout(release, ms)
      // Waiting to release must not keep the API (or a test run) alive.
      timer.unref()
    },
  }
}
