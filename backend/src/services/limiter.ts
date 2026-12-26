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
export function limitFetch(limit: ReturnType<typeof createLimiter>, base: Fetch): Fetch {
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
      })
    })
}
