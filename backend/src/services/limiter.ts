/** Runs tasks with at most `max` at a time; the rest wait their turn in the order they asked. */
export function createLimiter(max: number) {
  let active = 0
  const waiting: (() => void)[] = []
  async function limited<T>(task: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve))
    else active++
    try {
      return await task()
    } finally {
      // Hand the slot straight to the next in line, so `active` only drops when nobody waits.
      const next = waiting.shift()
      if (next) next()
      else active--
    }
  }
  return Object.assign(limited, { load: () => ({ running: active, waiting: waiting.length }) })
}
