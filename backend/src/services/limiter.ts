/**
 * Runs tasks with at most `max` at a time; the rest wait their turn in the order they asked. A background task (a
 * build's screens) may take at most `max - reserve` slots, and a waiting foreground task (an edit, a chat reply:
 * someone is watching it) goes first, so a few large builds never make a person's quick change wait behind them.
 */
export function createLimiter(max: number, reserve = 0) {
  const backgroundMax = Math.max(1, max - reserve)
  let active = 0
  let activeBackground = 0
  const waiting: (() => void)[] = []
  const waitingBackground: (() => void)[] = []
  const pump = () => {
    while (active < max) {
      const next = waiting.shift() ?? (activeBackground < backgroundMax ? waitingBackground.shift() : undefined)
      if (!next) return
      next()
    }
  }
  async function limited<T>(task: () => Promise<T>, background = false): Promise<T> {
    await new Promise<void>((resolve) => {
      ;(background ? waitingBackground : waiting).push(() => {
        active++
        if (background) activeBackground++
        resolve()
      })
      pump()
    })
    try {
      return await task()
    } finally {
      active--
      if (background) activeBackground--
      pump()
    }
  }
  return Object.assign(limited, { load: () => ({ running: active, waiting: waiting.length + waitingBackground.length, background: activeBackground }) })
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/**
 * Hand-back of a slot when a response body goes unread: a stream nobody reads or cancels would otherwise hold its
 * slot forever, and with every slot gone no model call could start again. Reset by every chunk, so a long reply
 * still streaming keeps its slot.
 */
const IDLE_RELEASE_MS = 180_000

/**
 * A fetch that counts against `limit` until its response body is finished, not only until the headers arrive: a
 * streamed model reply is a call in progress for as long as it streams. The slot is freed when the body ends,
 * fails, is cancelled or sits unread for IDLE_RELEASE_MS.
 */
export function limitFetch(limit: ReturnType<typeof createLimiter>, base: Fetch, background: () => boolean = () => false): Fetch {
  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      void limit(async () => {
        let res: Response
        try {
          res = await base(input, init)
        } catch (e) {
          reject(e)
          return
        }
        if (!res.body) {
          resolve(res)
          return
        }
        let release!: () => void
        const finished = new Promise<void>((r) => (release = r))
        let idle = setTimeout(release, IDLE_RELEASE_MS)
        const reader = res.body.getReader()
        const done = () => {
          clearTimeout(idle)
          release()
        }
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const chunk = await reader.read()
              clearTimeout(idle)
              if (chunk.done) {
                controller.close()
                done()
              } else {
                idle = setTimeout(release, IDLE_RELEASE_MS)
                controller.enqueue(chunk.value)
              }
            } catch (e) {
              controller.error(e)
              done()
            }
          },
          cancel(reason) {
            done()
            return reader.cancel(reason)
          },
        })
        resolve(new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers }))
        await finished
      }, background())
    })
}
